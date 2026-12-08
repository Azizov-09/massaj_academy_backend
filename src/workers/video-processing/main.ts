import 'reflect-metadata';
import { Worker } from 'bullmq';
import { parseEnvironment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { processAsset } from './process';
import { createLogger } from '../../infrastructure/logging/logger';

async function main() {
  const env = parseEnvironment(process.env);
  const logger = createLogger();
  const db = new PrismaService(env);
  const storage = new StorageService(env);
  await db.$connect();
  const worker = new Worker<{ assetId: string; attempt: number }>(
    'video-processing',
    async (job) => {
      await processAsset(db, storage, env, job.data.assetId, job.data.attempt, async (n) => {
        await job.updateProgress(n);
      });
    },
    {
      prefix: env.REDIS_PREFIX,
      connection: { url: env.REDIS_URL },
      concurrency: env.WORKER_CONCURRENCY,
      lockDuration: 60000,
    },
  );
  worker.on('failed', (job) => logger.error({ jobId: job?.id }, 'Media processing job failed'));
  worker.on('error', () => logger.error('Worker connection failed'));
  const shutdown = async () => {
    await worker.close();
    storage.onModuleDestroy();
    await db.$disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
}
void main().catch(() => {
  process.stderr.write('Worker startup failed\n');
  process.exit(1);
});
