import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, User } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { audit } from '../audit/audit.service';
import { AccessDto } from './permissions.dto';

// This single predicate drives lists, direct reads, progress, thumbnails and HLS segments.
export function accessibleLessonWhere(
  user: Pick<User, 'id' | 'status' | 'deletedAt' | 'accessMode'>,
): Prisma.LessonWhereInput {
  if (user.status !== 'ACTIVE' || user.deletedAt) return { id: { in: [] } };
  const availableLesson: Prisma.LessonWhereInput = {
    deletedAt: null,
    status: 'PUBLISHED',
    mediaAsset: { processingStatus: 'READY', cleanupAt: null },
  };

  if (user.accessMode === 'ALL') {
    return {
      ...availableLesson,
      category: { deletedAt: null, status: 'PUBLISHED' },
    };
  }

  return {
    ...availableLesson,
    category: { deletedAt: null },
    OR: [
      { category: { access: { some: { userId: user.id } } } },
      { access: { some: { userId: user.id } } },
    ],
  };
}

@Injectable()
export class PermissionsService {
  constructor(private readonly db: PrismaService) {}
  async get(id: string) {
    const user = await this.db.user.findFirst({
      where: { id, role: 'USER', deletedAt: null },
      select: {
        accessMode: true,
        accessVersion: true,
        categoryAccess: { select: { categoryId: true } },
        lessonAccess: { select: { lessonId: true } },
      },
    });
    if (!user) throw new NotFoundException();
    return {
      accessMode: user.accessMode,
      version: user.accessVersion,
      categoryIds: user.categoryAccess.map((a) => a.categoryId),
      lessonIds: user.lessonAccess.map((a) => a.lessonId),
    };
  }
  async replace(actorId: string, id: string, dto: AccessDto) {
    if (dto.accessMode === 'ALL' && (dto.categoryIds.length || dto.lessonIds.length))
      throw new BadRequestException('ALL mode requires empty selections');
    return this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id, role: 'USER', deletedAt: null, accessVersion: dto.version },
        data: { accessMode: dto.accessMode, accessVersion: { increment: 1 } },
      });
      if (!updated.count) throw new ConflictException('User missing or access version is stale');
      const [categories, lessons] = await Promise.all([
        tx.category.count({ where: { id: { in: dto.categoryIds }, deletedAt: null } }),
        tx.lesson.count({
          where: { id: { in: dto.lessonIds }, deletedAt: null, category: { deletedAt: null } },
        }),
      ]);
      if (categories !== dto.categoryIds.length || lessons !== dto.lessonIds.length)
        throw new BadRequestException('Selection contains missing resources');
      await tx.userCategoryAccess.deleteMany({ where: { userId: id } });
      await tx.userLessonAccess.deleteMany({ where: { userId: id } });
      if (dto.categoryIds.length)
        await tx.userCategoryAccess.createMany({
          data: dto.categoryIds.map((categoryId) => ({
            userId: id,
            categoryId,
            grantedBy: actorId,
          })),
        });
      if (dto.lessonIds.length)
        await tx.userLessonAccess.createMany({
          data: dto.lessonIds.map((lessonId) => ({ userId: id, lessonId, grantedBy: actorId })),
        });
      await audit(tx, actorId, 'PERMISSIONS_REPLACE', 'User', id, {
        accessMode: dto.accessMode,
        categoryIds: dto.categoryIds,
        lessonIds: dto.lessonIds,
        previousVersion: dto.version,
      });
      return {
        accessMode: dto.accessMode,
        version: dto.version + 1,
        categoryIds: dto.categoryIds,
        lessonIds: dto.lessonIds,
      };
    });
  }
}
