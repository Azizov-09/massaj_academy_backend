import { JwtService } from '@nestjs/jwt';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PlaybackService } from '../../src/modules/media/playback.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { StorageService } from '../../src/infrastructure/storage/storage.service';
import { Environment } from '../../src/config/env';
import { randomToken } from '../../src/common/utils/security';

describe('HLS gateway credential and manifest boundaries', () => {
  const jwt = new JwtService();
  const env = { PLAYBACK_SECRET: randomToken() } as Environment;
  const id = randomUUID();
  const userId = randomUUID();
  const assetId = randomUUID();
  const sid = randomUUID();
  let session: Record<string, unknown>;
  let lesson: Record<string, unknown> | null;
  let manifest: string;
  let gateway: PlaybackService;
  let getObject: jest.Mock;
  const sign = (extra = {}) =>
    jwt.signAsync(
      { sub: userId, sid, lessonId: id, assetId, purpose: 'learning', ...extra },
      {
        secret: env.PLAYBACK_SECRET,
        algorithm: 'HS256',
        ...('exp' in extra ? {} : { expiresIn: 60 }),
        issuer: 'massaj-academy',
        audience: 'playback',
      },
    );
  beforeEach(() => {
    session = {
      userId,
      expiresAt: new Date(Date.now() + 60000),
      revokedAt: null,
      user: { id: userId, role: 'USER', status: 'ACTIVE', deletedAt: null, accessMode: 'SELECTED' },
    };
    lesson = { mediaAsset: { playbackKey: `media/${assetId}/outputs/run/hls/index.m3u8` } };
    manifest = '#EXTM3U\n#EXTINF:6,\nsegment-000000.ts\n#EXT-X-ENDLIST\n';
    const db = {
      refreshSession: { findUnique: async () => session },
      lesson: { findFirst: async () => lesson },
    } as unknown as PrismaService;
    getObject = jest.fn(async () => ({ Body: { transformToString: async () => manifest } }));
    gateway = new PlaybackService(db, { get: getObject } as unknown as StorageService, jwt, env);
  });
  test('rewrites every segment and exposes no private object URL', async () => {
    const token = await sign();
    const file = await gateway.file(id, 'index.m3u8', token);
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString();
    expect(body).toContain(`segment-000000.ts?token=${token}`);
    expect(body).not.toContain('media/');
  });
  test('rejects tokens forged with a different key', async () => {
    const token = jwt.sign({ sub: userId }, { secret: randomToken() });
    await expect(gateway.file(id, 'index.m3u8', token)).rejects.toThrow(UnauthorizedException);
    expect(getObject).not.toHaveBeenCalled();
  });
  test('rejects an expired token', async () => {
    await expect(
      gateway.file(id, 'index.m3u8', await sign({ exp: Math.floor(Date.now() / 1000) - 1 })),
    ).rejects.toThrow();
  });
  test('rejects a token issued for another lesson', async () => {
    await expect(
      gateway.file(id, 'index.m3u8', await sign({ lessonId: randomUUID() })),
    ).rejects.toThrow(UnauthorizedException);
  });
  test('rejects revoked sessions before fetching bytes', async () => {
    session.revokedAt = new Date();
    await expect(gateway.file(id, 'index.m3u8', await sign())).rejects.toThrow(
      UnauthorizedException,
    );
    expect(getObject).not.toHaveBeenCalled();
  });
  test('rejects blocked user sessions', async () => {
    (session.user as Record<string, unknown>).status = 'BLOCKED';
    await expect(gateway.file(id, 'index.m3u8', await sign())).rejects.toThrow(
      UnauthorizedException,
    );
  });
  test('revoked object permission denies an already issued token', async () => {
    lesson = null;
    await expect(gateway.file(id, 'index.m3u8', await sign())).rejects.toThrow(NotFoundException);
    expect(getObject).not.toHaveBeenCalled();
  });
  test('preview purpose still requires current ADMIN role', async () => {
    await expect(
      gateway.file(id, 'index.m3u8', await sign({ purpose: 'preview' })),
    ).rejects.toThrow(UnauthorizedException);
  });
  test.each(['../source', 'source', 'thumbnail.jpg', 'segment-1.ts', 'index.m3u8/../../secret'])(
    'denies arbitrary object path %s',
    async (file) => {
      await expect(gateway.file(id, file, await sign())).rejects.toThrow(NotFoundException);
      expect(getObject).not.toHaveBeenCalled();
    },
  );
  test.each([
    '#EXTM3U\nhttps://example.com/segment.ts\n',
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://example.com/key"\n',
  ])('rejects external manifest references', async (value) => {
    manifest = value;
    await expect(gateway.file(id, 'index.m3u8', await sign())).rejects.toThrow(NotFoundException);
  });
});
