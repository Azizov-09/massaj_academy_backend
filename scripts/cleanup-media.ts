import 'reflect-metadata';
import { parseEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { StorageService } from '../src/infrastructure/storage/storage.service';
import { audit } from '../src/modules/audit/audit.service';

async function main() {
  const env = parseEnvironment(process.env);
  const db = new PrismaService(env);
  const storage = new StorageService(env);
  const cutoff = new Date(Date.now() - 7 * 86400000);
  try {
    if (process.argv.includes('--purge-archived')) {
      const retention = new Date(Date.now() - 30 * 86400000);
      await db.$transaction(async (tx) => {
        const lessons = await tx.lesson.deleteMany({
          where: {
            OR: [{ deletedAt: { lt: retention } }, { category: { deletedAt: { lt: retention } } }],
          },
        });
        const categories = await tx.category.deleteMany({
          where: { deletedAt: { lt: retention } },
        });
        await audit(tx, null, 'CONTENT_RETENTION_PURGE', 'Content', 'collection', {
          lessons: lessons.count,
          categories: categories.count,
          retentionDays: 30,
        });
      });
    }
    let outputCursor: string | undefined;
    do {
      const staleOutputs = await db.mediaAsset.findMany({
        where: {
          processingStatus: { in: ['READY', 'FAILED'] },
          updatedAt: { lt: cutoff },
          cleanupAt: null,
        },
        take: 100,
        orderBy: { id: 'asc' },
        ...(outputCursor ? { cursor: { id: outputCursor }, skip: 1 } : {}),
      });
      for (const candidate of staleOutputs)
        await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${candidate.id}::uuid FOR UPDATE`;
            const asset = await tx.mediaAsset.findUnique({ where: { id: candidate.id } });
            if (!asset || !['READY', 'FAILED'].includes(asset.processingStatus)) return;
            const keepPrefix =
              asset.processingStatus === 'READY'
                ? asset.processingRunId
                  ? `media/${asset.id}/outputs/${asset.processingRunId}/`
                  : `media/${asset.id}/outputs/`
                : undefined;
            await storage.removeStaleOutputs(asset.id, cutoff, keepPrefix);
          },
          { timeout: 60000 },
        );
      outputCursor = staleOutputs.length === 100 ? staleOutputs.at(-1)?.id : undefined;
    } while (outputCursor);
    // Mark under the same media row lock used by attachment; a marked asset cannot be reused.
    const candidates = await db.mediaAsset.findMany({
      where: {
        OR: [
          { cleanupAt: { not: null } },
          {
            updatedAt: { lt: cutoff },
            processingStatus: { in: ['UPLOADING', 'FAILED', 'READY'] },
            currentLesson: { is: null },
            pendingLesson: { is: null },
            categories: { none: {} },
          },
        ],
      },
      take: 100,
    });
    for (const candidate of candidates) {
      const marked = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${candidate.id}::uuid FOR UPDATE`;
        const asset = await tx.mediaAsset.findUnique({
          where: { id: candidate.id },
          include: {
            currentLesson: true,
            pendingLesson: true,
            categories: { select: { id: true } },
          },
        });
        if (
          !asset ||
          asset.currentLesson ||
          asset.pendingLesson ||
          asset.categories.length ||
          (!asset.cleanupAt &&
            (asset.updatedAt >= cutoff ||
              ['PROCESSING', 'UPLOADED'].includes(asset.processingStatus)))
        )
          return null;
        return tx.mediaAsset.update({ where: { id: asset.id }, data: { cleanupAt: new Date() } });
      });
      if (!marked) continue;
      if (marked.multipartId)
        await storage.abort(marked.storageKey, marked.multipartId).catch((error: unknown) => {
          if (!(error instanceof Error && error.name === 'NoSuchUpload')) throw error;
        });
      await storage.removePrefix(`media/${marked.id}/`);
      await db.mediaAsset.delete({ where: { id: marked.id } });
      process.stdout.write(`Removed unreferenced media ${marked.id}\n`);
    }
    // Retain revoked refresh tokens long enough for reuse detection, then expire them safely.
    await db.refreshSession.deleteMany({ where: { expiresAt: { lt: cutoff } } });
  } finally {
    storage.onModuleDestroy();
    await db.$disconnect();
  }
}
void main().catch(() => {
  process.stderr.write('Cleanup failed; marked records will retry on the next run\n');
  process.exit(1);
});
