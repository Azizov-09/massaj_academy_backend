import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PageQuery, pageArgs, pageResult } from '../../common/http.dto';
import { Prisma } from '../../generated/prisma/client';
import { audit } from '../audit/audit.service';
import { CreateLessonDto, UpdateLessonDto } from './lessons.dto';

export const mediaSelect = {
  id: true,
  kind: true,
  originalFileName: true,
  mimeType: true,
  sizeBytes: true,
  durationSeconds: true,
  processingStatus: true,
  processingProgress: true,
  processingError: true,
  createdAt: true,
} as const;
export const lessonSelect = {
  id: true,
  categoryId: true,
  title: true,
  description: true,
  sortOrder: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  mediaAsset: { select: mediaSelect },
  pendingMediaAsset: { select: mediaSelect },
} as const;

@Injectable()
export class LessonsService {
  constructor(private readonly db: PrismaService) {}
  async list(categoryId: string, q: PageQuery) {
    if (!(await this.db.category.findFirst({ where: { id: categoryId, deletedAt: null } })))
      throw new NotFoundException();
    const where: Prisma.LessonWhereInput = {
      categoryId,
      deletedAt: null,
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.lesson.findMany({
        where,
        select: lessonSelect,
        ...pageArgs(q),
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.db.lesson.count({ where }),
    ]);
    return pageResult(rows, total, q);
  }
  async get(id: string) {
    const row = await this.db.lesson.findFirst({
      where: { id, deletedAt: null },
      select: lessonSelect,
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async availableMedia(tx: Prisma.TransactionClient, id: string, lessonId?: string) {
    // Serialize attachment against cleanup and worker reference swaps.
    await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${id}::uuid FOR UPDATE`;
    const asset = await tx.mediaAsset.findUnique({
      where: { id },
      include: { currentLesson: true, pendingLesson: true },
    });
    if (
      !asset ||
      asset.kind !== 'VIDEO' ||
      asset.cleanupAt ||
      (asset.currentLesson && asset.currentLesson.id !== lessonId) ||
      (asset.pendingLesson && asset.pendingLesson.id !== lessonId)
    )
      throw new BadRequestException('Video is unavailable or already attached');
    return asset;
  }
  async create(actor: string, categoryId: string, dto: CreateLessonDto) {
    return this.db.$transaction(async (tx) => {
      if (!(await tx.category.findFirst({ where: { id: categoryId, deletedAt: null } })))
        throw new NotFoundException();
      const asset = await this.availableMedia(tx, dto.mediaAssetId);
      if (dto.status === 'PUBLISHED' && asset.processingStatus !== 'READY')
        throw new BadRequestException('Video must be READY to publish');
      const row = await tx.lesson.create({
        data: {
          categoryId,
          title: dto.title,
          description: dto.description,
          mediaAssetId: dto.mediaAssetId,
          status: dto.status,
          sortOrder: dto.sortOrder,
        },
        select: lessonSelect,
      });
      await audit(tx, actor, 'LESSON_CREATE', 'Lesson', row.id);
      return row;
    });
  }
  async update(actor: string, id: string, dto: UpdateLessonDto) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Lesson" WHERE id = ${id}::uuid FOR UPDATE`;
      const existing = await tx.lesson.findFirst({
        where: { id, deletedAt: null },
        include: { mediaAsset: true },
      });
      if (!existing) throw new NotFoundException();
      if (
        dto.categoryId &&
        !(await tx.category.findFirst({ where: { id: dto.categoryId, deletedAt: null } }))
      )
        throw new BadRequestException('Category unavailable');
      let mediaAssetId = existing.mediaAssetId;
      let pendingMediaAssetId = existing.pendingMediaAssetId;
      if (dto.mediaAssetId && dto.mediaAssetId !== existing.mediaAssetId) {
        const replacement = await this.availableMedia(tx, dto.mediaAssetId, id);
        if (replacement.processingStatus === 'READY') {
          mediaAssetId = replacement.id;
          pendingMediaAssetId = null;
        } else {
          pendingMediaAssetId = replacement.id;
        }
      }
      const active =
        mediaAssetId === existing.mediaAssetId
          ? existing.mediaAsset
          : await tx.mediaAsset.findUniqueOrThrow({ where: { id: mediaAssetId } });
      if ((dto.status ?? existing.status) === 'PUBLISHED' && active.processingStatus !== 'READY')
        throw new BadRequestException('Video must be READY to publish');
      const row = await tx.lesson.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description,
          categoryId: dto.categoryId,
          status: dto.status,
          sortOrder: dto.sortOrder,
          mediaAssetId,
          pendingMediaAssetId,
        },
        select: lessonSelect,
      });
      await audit(
        tx,
        actor,
        dto.mediaAssetId ? 'VIDEO_REPLACEMENT' : 'LESSON_UPDATE',
        'Lesson',
        id,
      );
      return row;
    });
  }
  async archive(actor: string, id: string) {
    return this.db.$transaction(async (tx) => {
      if (
        !(
          await tx.lesson.updateMany({
            where: { id, deletedAt: null },
            data: { deletedAt: new Date(), status: 'DRAFT', pendingMediaAssetId: null },
          })
        ).count
      )
        throw new NotFoundException();
      await audit(tx, actor, 'LESSON_DELETE', 'Lesson', id);
      return { deleted: true };
    });
  }
  async reorder(actor: string, categoryId: string, ids: string[]) {
    return this.db.$transaction(async (tx) => {
      if (
        (await tx.lesson.count({ where: { id: { in: ids }, categoryId, deletedAt: null } })) !==
        ids.length
      )
        throw new BadRequestException('Invalid lesson selection');
      for (const [sortOrder, id] of ids.entries())
        await tx.lesson.update({ where: { id }, data: { sortOrder } });
      await audit(tx, actor, 'LESSON_REORDER', 'Category', categoryId, { ids });
      return { reordered: ids.length };
    });
  }
}
