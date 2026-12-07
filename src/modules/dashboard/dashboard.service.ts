import { Injectable, Inject } from '@nestjs/common';
import { ENV, Environment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { userSelect } from '../users/user.select';
import { mediaSelect } from '../lessons/lessons.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: PrismaService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  async get() {
    const [
      users,
      activeUsers,
      blockedUsers,
      categories,
      lessons,
      publishedLessons,
      processingMedia,
      storage,
      uploaded,
      readyOutputs,
      recentUsers,
      recentMedia,
      recentActivity,
    ] = await this.db.$transaction(
      [
        this.db.user.count({ where: { role: 'USER', deletedAt: null } }),
        this.db.user.count({ where: { role: 'USER', status: 'ACTIVE', deletedAt: null } }),
        this.db.user.count({ where: { role: 'USER', status: 'BLOCKED', deletedAt: null } }),
        this.db.category.count({ where: { deletedAt: null } }),
        this.db.lesson.count({ where: { deletedAt: null, category: { deletedAt: null } } }),
        this.db.lesson.count({
          where: {
            deletedAt: null,
            status: 'PUBLISHED',
            category: { deletedAt: null, status: 'PUBLISHED' },
            mediaAsset: { processingStatus: 'READY' },
          },
        }),
        this.db.mediaAsset.count({
          where: { processingStatus: { in: ['UPLOADED', 'PROCESSING'] } },
        }),
        this.db.mediaAsset.aggregate({ _sum: { sizeBytes: true, storedBytes: true } }),
        this.db.mediaAsset.aggregate({
          where: { uploadedAt: { not: null } },
          _sum: { sizeBytes: true },
        }),
        this.db.mediaAsset.aggregate({
          where: { processingStatus: 'READY' },
          _sum: { storedBytes: true },
        }),
        this.db.user.findMany({
          where: { role: 'USER', deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: userSelect,
        }),
        this.db.mediaAsset.findMany({
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: mediaSelect,
        }),
        this.db.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      users,
      activeUsers,
      blockedUsers,
      categories,
      lessons,
      publishedLessons,
      processingMedia,
      storageUsageBytes: (
        (uploaded._sum.sizeBytes ?? 0n) + (readyOutputs._sum.storedBytes ?? 0n)
      ).toString(),
      storageReservedBytes: (
        (storage._sum.sizeBytes ?? 0n) + (storage._sum.storedBytes ?? 0n)
      ).toString(),
      storageQuotaBytes: String(this.env.STORAGE_QUOTA_BYTES),
      recentUsers,
      recentMedia,
      recentActivity,
    };
  }
}
