import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PageQuery, pageArgs, pageResult } from '../../common/http.dto';
import { Prisma } from '../../generated/prisma/client';
import { audit } from '../audit/audit.service';
import { CreateCategoryDto, UpdateCategoryDto } from './categories.dto';

export const categorySelect = {
  id: true,
  title: true,
  description: true,
  coverAssetId: true,
  sortOrder: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;
@Injectable()
export class CategoriesService {
  constructor(private readonly db: PrismaService) {}
  async list(q: PageQuery) {
    const where: Prisma.CategoryWhereInput = {
      deletedAt: null,
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, count] = await this.db.$transaction([
      this.db.category.findMany({
        where,
        select: categorySelect,
        ...pageArgs(q),
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.db.category.count({ where }),
    ]);
    return pageResult(rows, count, q);
  }
  async get(id: string) {
    const row = await this.db.category.findFirst({
      where: { id, deletedAt: null },
      select: categorySelect,
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async checkCover(tx: Prisma.TransactionClient, id?: string | null) {
    if (id) await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${id}::uuid FOR UPDATE`;
    if (
      id &&
      !(await tx.mediaAsset.findFirst({
        where: { id, kind: 'COVER', processingStatus: 'READY', cleanupAt: null },
      }))
    )
      throw new BadRequestException('Cover must be a ready image');
  }
  async create(actor: string, dto: CreateCategoryDto) {
    return this.db.$transaction(async (tx) => {
      await this.checkCover(tx, dto.coverAssetId);
      const row = await tx.category.create({
        data: {
          title: dto.title,
          description: dto.description,
          coverAssetId: dto.coverAssetId,
          status: dto.status,
          sortOrder: dto.sortOrder,
        },
        select: categorySelect,
      });
      await audit(tx, actor, 'CATEGORY_CREATE', 'Category', row.id);
      return row;
    });
  }
  async update(actor: string, id: string, dto: UpdateCategoryDto) {
    return this.db.$transaction(async (tx) => {
      const exists = await tx.category.findFirst({ where: { id, deletedAt: null } });
      if (!exists) throw new NotFoundException();
      await this.checkCover(tx, dto.coverAssetId);
      const row = await tx.category.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description,
          coverAssetId: dto.coverAssetId,
          status: dto.status,
          sortOrder: dto.sortOrder,
        },
        select: categorySelect,
      });
      await audit(tx, actor, 'CATEGORY_UPDATE', 'Category', id);
      return row;
    });
  }
  async archive(actor: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const row = await tx.category.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date(), status: 'DRAFT' },
      });
      if (!row.count) throw new NotFoundException();
      await audit(tx, actor, 'CATEGORY_DELETE', 'Category', id);
      return { deleted: true };
    });
  }
  async reorder(actor: string, ids: string[]) {
    return this.db.$transaction(async (tx) => {
      if ((await tx.category.count({ where: { id: { in: ids }, deletedAt: null } })) !== ids.length)
        throw new BadRequestException('Invalid category selection');
      for (const [sortOrder, id] of ids.entries())
        await tx.category.update({ where: { id }, data: { sortOrder } });
      await audit(tx, actor, 'CATEGORY_REORDER', 'Category', 'collection', { ids });
      return { reordered: ids.length };
    });
  }
}
