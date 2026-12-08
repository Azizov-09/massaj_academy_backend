import {
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Readable } from 'node:stream';
import { ENV, Environment } from '../../config/env';
import { Principal } from '../../common/decorators/auth';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { accessibleLessonWhere } from '../permissions/permissions.service';
import { isSessionActive } from '../../common/utils/session';

interface PlaybackClaims {
  sub: string;
  sid: string;
  lessonId: string;
  assetId: string;
  purpose: 'learning' | 'preview';
}
@Injectable()
export class PlaybackService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  async issue(p: Principal, id: string, preview = false) {
    const lesson = await this.db.lesson.findFirst({
      where:
        preview && p.user.role === 'ADMIN'
          ? {
              id,
              deletedAt: null,
              category: { deletedAt: null },
              mediaAsset: { processingStatus: 'READY', cleanupAt: null },
            }
          : { AND: [{ id }, accessibleLessonWhere(p.user)] },
      select: { mediaAssetId: true },
    });
    if (!lesson) throw new NotFoundException();
    const token = await this.jwt.signAsync(
      {
        sub: p.user.id,
        sid: p.sessionId,
        lessonId: id,
        assetId: lesson.mediaAssetId,
        purpose: preview ? 'preview' : 'learning',
      },
      {
        secret: this.env.PLAYBACK_SECRET,
        expiresIn: this.env.PLAYBACK_TTL_SECONDS,
        algorithm: 'HS256',
        issuer: 'massaj-academy',
        audience: 'playback',
      },
    );
    return {
      url: `${this.env.PUBLIC_API_URL}/api/v1/playback/${id}/index.m3u8?token=${encodeURIComponent(token)}`,
      expiresIn: this.env.PLAYBACK_TTL_SECONDS,
    };
  }
  async file(id: string, file: string, token: string) {
    if (!/^(index\.m3u8|segment-\d{6}\.ts)$/.test(file) || token.length > 2048)
      throw new NotFoundException();
    let claims: PlaybackClaims;
    try {
      claims = await this.jwt.verifyAsync<PlaybackClaims>(token, {
        secret: this.env.PLAYBACK_SECRET,
        algorithms: ['HS256'],
        issuer: 'massaj-academy',
        audience: 'playback',
      });
    } catch {
      throw new UnauthorizedException();
    }
    if (
      claims.lessonId !== id ||
      !['learning', 'preview'].includes(claims.purpose) ||
      typeof claims.sid !== 'string' ||
      typeof claims.assetId !== 'string'
    )
      throw new UnauthorizedException();
    const session = await this.db.refreshSession.findUnique({
      where: { id: claims.sid },
      include: { user: true },
    });
    if (
      !session ||
      session.userId !== claims.sub ||
      !(await isSessionActive(this.db, session)) ||
      session.user.status !== 'ACTIVE' ||
      session.user.deletedAt
    )
      throw new UnauthorizedException();
    const preview = claims.purpose === 'preview' && session.user.role === 'ADMIN';
    if (claims.purpose === 'preview' && !preview) throw new UnauthorizedException();
    const lesson = await this.db.lesson.findFirst({
      where: {
        AND: [
          { id, mediaAssetId: claims.assetId },
          preview
            ? {
                deletedAt: null,
                category: { deletedAt: null },
                mediaAsset: { processingStatus: 'READY', cleanupAt: null },
              }
            : accessibleLessonWhere(session.user),
        ],
      },
      include: { mediaAsset: true },
    });
    if (!lesson?.mediaAsset.playbackKey) throw new NotFoundException();
    const prefix = lesson.mediaAsset.playbackKey.slice(
      0,
      lesson.mediaAsset.playbackKey.lastIndexOf('/') + 1,
    );
    const object = await this.storage.get(`${prefix}${file}`);
    if (!object.Body) throw new NotFoundException();
    if (file === 'index.m3u8') {
      const manifest = await object.Body.transformToString();
      const rewritten = manifest
        .split('\n')
        .map((line) => {
          const name = line.trim();
          if (!name || name.startsWith('#')) {
            if (/URI\s*=/.test(name)) throw new NotFoundException();
            return line;
          }
          if (!/^segment-\d{6}\.ts$/.test(name)) throw new NotFoundException();
          return `${name}?token=${encodeURIComponent(token)}`;
        })
        .join('\n');
      return new StreamableFile(Buffer.from(rewritten), { type: 'application/vnd.apple.mpegurl' });
    }
    if (!(object.Body instanceof Readable)) throw new NotFoundException();
    return new StreamableFile(object.Body, { type: 'video/mp2t', length: object.ContentLength });
  }
  async thumbnail(p: Principal, lessonId: string, preview = false) {
    const lesson = await this.db.lesson.findFirst({
      where:
        preview && p.user.role === 'ADMIN'
          ? {
              id: lessonId,
              deletedAt: null,
              category: { deletedAt: null },
              mediaAsset: { processingStatus: 'READY', cleanupAt: null },
            }
          : { AND: [{ id: lessonId }, accessibleLessonWhere(p.user)] },
      include: { mediaAsset: true },
    });
    if (!lesson?.mediaAsset.thumbnailKey) throw new NotFoundException();
    const object = await this.storage.get(lesson.mediaAsset.thumbnailKey);
    if (!(object.Body instanceof Readable)) throw new NotFoundException();
    return new StreamableFile(object.Body, { type: 'image/jpeg', length: object.ContentLength });
  }
  async cover(p: Principal, categoryId: string, preview = false) {
    const category = await this.db.category.findFirst({
      where: {
        id: categoryId,
        ...(preview && p.user.role === 'ADMIN'
          ? { deletedAt: null }
          : { lessons: { some: accessibleLessonWhere(p.user) } }),
        coverAsset: { processingStatus: 'READY', cleanupAt: null },
      },
      include: { coverAsset: true },
    });
    if (!category?.coverAsset?.thumbnailKey) throw new NotFoundException();
    const object = await this.storage.get(category.coverAsset.thumbnailKey);
    if (!(object.Body instanceof Readable)) throw new NotFoundException();
    return new StreamableFile(object.Body, { type: 'image/jpeg', length: object.ContentLength });
  }
}
