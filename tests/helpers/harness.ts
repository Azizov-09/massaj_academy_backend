import 'reflect-metadata';
import { config } from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomToken, hashPassword } from '../../src/common/utils/security';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { ENV, Environment } from '../../src/config/env';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { QueueService } from '../../src/infrastructure/queue/queue.service';
import { StorageService } from '../../src/infrastructure/storage/storage.service';
import { randomUUID } from 'node:crypto';

export async function resetRateLimits(h: { queue: QueueService }) {
  const redis = await h.queue.connectedRedis();
  for (const pattern of [`${h.queue.prefix}:rate:*`, `${h.queue.prefix}:login-fail:*`]) {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
  }
}

export async function harness() {
  config({ path: process.env.TEST_ENV_FILE ?? '.env.test', override: true, quiet: true });
  if (
    !process.env.DATABASE_URL?.split('?')[0]?.endsWith('/academy_test') ||
    !process.env.REDIS_URL?.endsWith('/15') ||
    process.env.S3_BUCKET !== 'academy-test-private'
  ) {
    throw new Error(
      'Real integration tests require isolated academy_test PostgreSQL, Redis DB 15 and academy-test-private bucket. Run node scripts/init-env.cjs --test and docker compose --profile test run --rm tests.',
    );
  }
  process.env.REDIS_PREFIX = `academy-test-${randomUUID()}`;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    bodyParser: false,
    abortOnError: false,
  });
  configureApp(app);
  try {
    await app.init();
    const db = app.get(PrismaService);
    const queue = app.get(QueueService);
    const storage = app.get(StorageService);
    const env = app.get<Environment>(ENV);
    // Fail before any fixture mutation, identifying the unavailable dependency without secrets.
    await db.$queryRaw`SELECT 1`.catch(() => {
      throw new Error('Academy isolated test PostgreSQL is unavailable');
    });
    await queue
      .connectedRedis()
      .then((redis) => redis.ping())
      .catch(() => {
        throw new Error('Academy isolated test Redis is unavailable');
      });
    await storage.health().catch(() => {
      throw new Error('Academy isolated test MinIO bucket is unavailable');
    });
    await db.$executeRawUnsafe(
      'TRUNCATE TABLE "AuditLog", "LessonProgress", "UserLessonAccess", "UserCategoryAccess", "RefreshSession", "Lesson", "Category", "MediaAsset", "User", "SystemSettings" CASCADE',
    );
    const password = randomToken();
    const passwordHash = await hashPassword(password);
    const admin = await db.user.create({
      data: {
        firstName: 'Test',
        lastName: 'Admin',
        phone: '+998901234567',
        passwordHash,
        role: 'ADMIN',
        accessMode: 'ALL',
      },
    });
    const user = await db.user.create({
      data: { firstName: 'Test', lastName: 'User', phone: '+998911234567', passwordHash },
    });
    const api = request(app.getHttpServer());
    const origin = env.CORS_ORIGINS.split(',')[0]!;
    const login = async (phone = admin.phone, secret = password) => {
      const response = await api
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({ phone, password: secret })
        .expect(200);
      const cookies = response.headers['set-cookie'] as unknown as string[];
      return {
        access: response.body.data.accessToken as string,
        csrf: response.body.data.csrfToken as string,
        cookies: cookies.map((cookie) => cookie.split(';')[0]!).join('; '),
      };
    };
    const adminTokens = await login();
    const userTokens = await login(user.phone);
    const category = await db.category.create({
      data: { title: 'Published category', status: 'PUBLISHED' },
    });
    const otherCategory = await db.category.create({
      data: { title: 'Other category', status: 'PUBLISHED' },
    });
    const makeLesson = async (categoryId = category.id, ready = true, published = true) => {
      const asset = await db.mediaAsset.create({
        data: {
          ownerId: admin.id,
          originalFileName: 'fixture.mp4',
          storageKey: `fixtures/${randomToken()}`,
          mimeType: 'video/mp4',
          sizeBytes: 128n,
          durationSeconds: 60,
          processingStatus: ready ? 'READY' : 'PROCESSING',
          uploadExpiresAt: new Date(Date.now() + 60000),
          uploadedAt: new Date(),
        },
      });
      return db.lesson.create({
        data: {
          title: 'Test lesson',
          categoryId,
          mediaAssetId: asset.id,
          status: published ? 'PUBLISHED' : 'DRAFT',
        },
      });
    };
    const first = await makeLesson();
    const second = await makeLesson();
    const other = await makeLesson(otherCategory.id);
    return {
      app,
      db,
      queue,
      storage,
      env,
      api,
      origin,
      password,
      admin,
      user,
      login,
      adminTokens,
      userTokens,
      category,
      otherCategory,
      first,
      second,
      other,
      makeLesson,
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}
export type Harness = Awaited<ReturnType<typeof harness>>;
