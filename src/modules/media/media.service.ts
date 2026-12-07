import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { ENV, Environment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { QueueService } from '../../infrastructure/queue/queue.service';
import { mediaSelect } from '../lessons/lessons.service';
import { audit } from '../audit/audit.service';
import { MediaAsset } from '../../generated/prisma/client';
import { UploadDto } from './media.dto';

export const PART_BYTES = 16 * 1024 * 1024;
@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private reconciling = false;
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      void this.reconcile().catch(() => undefined);
    }, 30000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const assets = await this.db.mediaAsset.findMany({
        where: { processingStatus: 'UPLOADED', cleanupAt: null },
        take: 100,
        orderBy: { updatedAt: 'asc' },
      });
      for (const asset of assets) await this.queue.enqueue(asset.id, asset.processingAttempt);
    } finally {
      this.reconciling = false;
    }
  }
  async create(actor: string, dto: UploadDto) {
    const allowed =
      dto.kind === 'COVER'
        ? ['image/jpeg', 'image/png', 'image/webp']
        : ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'];
    if (!allowed.includes(dto.mimeType)) throw new BadRequestException('Unsupported media type');
    if (
      dto.sizeBytes >
      (dto.kind === 'COVER'
        ? Math.min(this.env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024)
        : this.env.MAX_UPLOAD_BYTES)
    )
      throw new BadRequestException('File exceeds upload limit');
    const id = randomUUID();
    const storageKey = `media/${id}/source`;
    // A reservation is committed before contacting S3. Cleanup recovers interrupted uploads.
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7613301)::text AS locked`;
      const usage = await tx.mediaAsset.aggregate({ _sum: { sizeBytes: true, storedBytes: true } });
      if (
        (usage._sum.sizeBytes ?? 0n) + (usage._sum.storedBytes ?? 0n) + BigInt(dto.sizeBytes) >
        BigInt(this.env.STORAGE_QUOTA_BYTES)
      )
        throw new ConflictException('Storage quota exceeded');
      await tx.mediaAsset.create({
        data: {
          id,
          ownerId: actor,
          kind: dto.kind,
          originalFileName: basename(dto.fileName.replaceAll('\\', '/')).replace(
            /[\x00-\x1f]/g,
            '',
          ),
          mimeType: dto.mimeType,
          sizeBytes: BigInt(dto.sizeBytes),
          storageKey,
          uploadExpiresAt: new Date(Date.now() + 86400000),
        },
      });
      await audit(tx, actor, 'MEDIA_UPLOAD_START', 'MediaAsset', id, {
        sizeBytes: dto.sizeBytes,
        kind: dto.kind,
      });
    });
    try {
      const multipartId = await this.storage.createMultipart(storageKey, dto.mimeType);
      await this.db.mediaAsset.update({ where: { id }, data: { multipartId } });
    } catch {
      await this.db.mediaAsset.update({
        where: { id },
        data: { processingStatus: 'FAILED', processingError: 'Upload initialization failed' },
      });
      throw new BadRequestException('Upload initialization failed');
    }
    return {
      id,
      partSize: PART_BYTES,
      partCount: Math.ceil(dto.sizeBytes / PART_BYTES),
      expiresAt: new Date(Date.now() + 86400000),
    };
  }
  private async owned(actor: string, id: string) {
    const asset = await this.db.mediaAsset.findFirst({
      where: { id, ownerId: actor, cleanupAt: null },
    });
    if (!asset) throw new NotFoundException();
    return asset;
  }
  private uploading(asset: MediaAsset) {
    if (
      asset.processingStatus !== 'UPLOADING' ||
      !asset.multipartId ||
      asset.uploadExpiresAt < new Date()
    )
      throw new ConflictException('Upload is unavailable or expired');
    return asset.multipartId;
  }
  async part(actor: string, id: string, partNumber: number) {
    const asset = await this.owned(actor, id);
    const uploadId = this.uploading(asset);
    const count = Math.ceil(Number(asset.sizeBytes) / PART_BYTES);
    if (partNumber > count) throw new BadRequestException('Invalid part number');
    const size = Math.min(PART_BYTES, Number(asset.sizeBytes) - (partNumber - 1) * PART_BYTES);
    return {
      partNumber,
      sizeBytes: size,
      url: await this.storage.partUrl(asset.storageKey, uploadId, partNumber, size),
      expiresIn: 300,
    };
  }
  async status(id: string) {
    const asset = await this.db.mediaAsset.findFirst({
      where: { id, cleanupAt: null },
      select: { ...mediaSelect, storageKey: true, multipartId: true, uploadExpiresAt: true },
    });
    if (!asset) throw new NotFoundException();
    const { storageKey, multipartId, ...publicAsset } = asset;
    const parts =
      asset.processingStatus === 'UPLOADING' && multipartId
        ? await this.storage.parts(storageKey, multipartId)
        : [];
    return {
      ...publicAsset,
      parts,
      uploadedBytes: parts.reduce((sum, p) => sum + p.size, 0),
      partSize: PART_BYTES,
    };
  }
  async complete(actor: string, id: string) {
    await this.owned(actor, id);
    const asset = await this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${id}::uuid FOR UPDATE`;
        const row = await tx.mediaAsset.findUniqueOrThrow({ where: { id } });
        if (row.processingStatus !== 'UPLOADING') return row;
        const uploadId = this.uploading(row);
        let exists = false;
        try {
          exists =
            (await this.storage.head(row.storageKey)).ContentLength === Number(row.sizeBytes);
        } catch {
          /* Multipart not finalized yet. */
        }
        if (!exists) {
          const parts = await this.storage.parts(row.storageKey, uploadId);
          const count = Math.ceil(Number(row.sizeBytes) / PART_BYTES);
          if (
            parts.length !== count ||
            parts.some(
              (p, i) =>
                p.partNumber !== i + 1 ||
                p.size !== Math.min(PART_BYTES, Number(row.sizeBytes) - i * PART_BYTES),
            )
          )
            throw new BadRequestException('Missing or invalid upload parts');
          await this.storage.complete(row.storageKey, uploadId, parts);
        }
        const object = await this.storage.head(row.storageKey);
        if (object.ContentLength !== Number(row.sizeBytes))
          throw new BadRequestException('Uploaded size mismatch');
        await audit(tx, actor, 'MEDIA_UPLOAD_COMPLETE', 'MediaAsset', id);
        return tx.mediaAsset.update({
          where: { id },
          data: { processingStatus: 'UPLOADED', multipartId: null, uploadedAt: new Date() },
        });
      },
      { timeout: 60000 },
    );
    if (asset.processingStatus === 'UPLOADED') {
      // Database status is a durable outbox; reconcile retries if Redis is unavailable.
      await this.queue.enqueue(id, asset.processingAttempt).catch(() => undefined);
    }
    return { id, processingStatus: asset.processingStatus };
  }
  async cancel(actor: string, id: string) {
    const asset = await this.owned(actor, id);
    this.uploading(asset);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.mediaAsset.findUniqueOrThrow({ where: { id } });
      this.uploading(row);
      await this.storage.abort(row.storageKey, row.multipartId!);
      await tx.mediaAsset.update({
        where: { id },
        data: {
          processingStatus: 'FAILED',
          multipartId: null,
          processingError: 'Upload cancelled',
          uploadExpiresAt: new Date(0),
        },
      });
      await audit(tx, actor, 'MEDIA_UPLOAD_CANCEL', 'MediaAsset', id);
    });
    return { cancelled: true };
  }
  async retry(actor: string, id: string) {
    const asset = await this.db.$transaction(async (tx) => {
      const result = await tx.mediaAsset.updateMany({
        where: {
          id,
          processingStatus: 'FAILED',
          multipartId: null,
          cleanupAt: null,
          uploadedAt: { not: null },
        },
        data: {
          processingStatus: 'UPLOADED',
          processingError: null,
          processingProgress: 0,
          processingAttempt: { increment: 1 },
        },
      });
      // Validation failures are retryable after a successful source download too.
      if (!result.count) throw new ConflictException('Media is not retryable');
      await audit(tx, actor, 'MEDIA_RETRY', 'MediaAsset', id);
      return tx.mediaAsset.findUniqueOrThrow({ where: { id } });
    });
    await this.queue.enqueue(id, asset.processingAttempt).catch(() => undefined);
    return { id, processingStatus: 'UPLOADED' };
  }
}
