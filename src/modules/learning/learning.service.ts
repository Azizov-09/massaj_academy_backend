import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { User, Prisma } from '../../generated/prisma/client';
import { accessibleLessonWhere } from '../permissions/permissions.service';
import { PageQuery, pageArgs, pageResult } from '../../common/http.dto';
import { categorySelect } from '../categories/categories.service';

export const learningLessonSelect = {
  id: true,
  categoryId: true,
  title: true,
  description: true,
  sortOrder: true,
  mediaAsset: { select: { durationSeconds: true } },
} as const;
@Injectable()
export class LearningService {
  constructor(private readonly db: PrismaService) {}
  async categories(user: User, q: PageQuery) {
    const where: Prisma.CategoryWhereInput = {
      deletedAt: null,
      status: 'PUBLISHED',
      lessons: { some: accessibleLessonWhere(user) },
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.category.findMany({
        where,
        select: categorySelect,
        ...pageArgs(q),
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.db.category.count({ where }),
    ]);
    return pageResult(rows, total, q);
  }
  async category(user: User, id: string) {
    const row = await this.db.category.findFirst({
      where: { id, lessons: { some: accessibleLessonWhere(user) } },
      select: categorySelect,
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  async lessons(user: User, categoryId: string, q: PageQuery) {
    await this.category(user, categoryId);
    const where: Prisma.LessonWhereInput = {
      AND: [
        accessibleLessonWhere(user),
        { categoryId },
        ...(q.search ? [{ title: { contains: q.search, mode: 'insensitive' as const } }] : []),
      ],
    };
    const [rows, total] = await this.db.$transaction([
      this.db.lesson.findMany({
        where,
        select: learningLessonSelect,
        ...pageArgs(q),
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.db.lesson.count({ where }),
    ]);
    return pageResult(rows, total, q);
  }
  async lesson(user: User, id: string) {
    const row = await this.db.lesson.findFirst({
      where: { AND: [{ id }, accessibleLessonWhere(user)] },
      select: {
        ...learningLessonSelect,
        progress: {
          where: { userId: user.id },
          select: { watchedSeconds: true, completedAt: true, updatedAt: true },
        },
      },
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  async progress(user: User, id: string, watchedSeconds: number) {
    const lesson = await this.lesson(user, id);
    const duration = lesson.mediaAsset.durationSeconds;
    if (!duration || watchedSeconds > duration + 2)
      throw new BadRequestException('Progress exceeds lesson duration');
    const seconds = Math.min(watchedSeconds, duration);
    return this.db.lessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId: id } },
      create: {
        userId: user.id,
        lessonId: id,
        watchedSeconds: seconds,
        completedAt: seconds >= duration * 0.95 ? new Date() : null,
      },
      update: {
        watchedSeconds: seconds,
        completedAt: seconds >= duration * 0.95 ? new Date() : null,
      },
      select: { lessonId: true, watchedSeconds: true, completedAt: true, updatedAt: true },
    });
  }
}
