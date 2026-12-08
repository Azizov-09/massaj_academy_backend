import 'reflect-metadata';
import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { StorageService } from '../src/infrastructure/storage/storage.service';
import { assertDemoDatabase } from './lib/demo-safety';

async function main() {
  assertDemoDatabase(process.env);
  const env = parseEnvironment(process.env);
  const db = new PrismaService(env);
  const storage = new StorageService(env);
  try {
    const manifest = JSON.parse(await readFile('tmp/runtime/demo-credentials.json', 'utf8')) as {
      admin: { id: string };
      users: { id: string }[];
      categories: { id: string }[];
      lessons: { id: string }[];
    };
    const userIds = [manifest.admin.id, ...manifest.users.map((u) => u.id)];
    const users = await db.user.findMany({
      where: { id: { in: userIds } },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        phone: true,
        role: true,
        status: true,
        accessMode: true,
        accessVersion: true,
      },
    });
    const categories = await db.category.findMany({
      where: { id: { in: manifest.categories.map((c) => c.id) } },
      orderBy: { id: 'asc' },
    });
    const lessons = await db.lesson.findMany({
      where: { id: { in: manifest.lessons.map((l) => l.id) } },
      orderBy: { id: 'asc' },
      include: { mediaAsset: true },
    });
    const grants = await db.userCategoryAccess.findMany({
      where: { userId: { in: userIds } },
      orderBy: { id: 'asc' },
    });
    const individual = await db.userLessonAccess.findMany({
      where: { userId: { in: userIds } },
      orderBy: { id: 'asc' },
    });
    const progress = await db.lessonProgress.findMany({
      where: { userId: { in: userIds } },
      orderBy: { id: 'asc' },
    });
    const settings = await db.systemSettings.findMany({ orderBy: { id: 'asc' } });
    const objects: { key: string; etag?: string; bytes?: number }[] = [];
    for (const lesson of lessons) {
      assert.equal(lesson.mediaAsset.processingStatus, 'READY');
      for (const key of [
        lesson.mediaAsset.storageKey,
        lesson.mediaAsset.playbackKey,
        lesson.mediaAsset.thumbnailKey,
      ]) {
        assert.ok(key);
        const head = await storage.head(key);
        assert.ok(head.ContentLength && head.ContentLength > 0);
        objects.push({ key, etag: head.ETag, bytes: head.ContentLength });
      }
    }
    assert.equal(users.length, 21);
    assert.equal(categories.length, 6);
    assert.equal(lessons.length, 18);
    assert.ok(progress.length, 'Browser playback must have persisted demo progress');
    const digest = createHash('sha256')
      .update(
        JSON.stringify(
          { users, categories, lessons, grants, individual, progress, settings, objects },
          (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
        ),
      )
      .digest('hex');
    const summary = {
      digest,
      users: users.length,
      categories: categories.length,
      lessons: lessons.length,
      objects: objects.length,
      progress: progress.length,
      grants: grants.length + individual.length,
    };
    const file = 'tmp/runtime/persistence-before.json';
    if (process.argv.includes('--capture')) await writeFile(file, JSON.stringify(summary, null, 2));
    else {
      assert.deepEqual(summary, JSON.parse(await readFile(file, 'utf8')));
      await writeFile(
        'tmp/runtime/persistence-verified.json',
        JSON.stringify({ ...summary, verifiedAt: new Date().toISOString() }, null, 2),
      );
    }
    process.stdout.write(
      `Persistence ${process.argv.includes('--capture') ? 'snapshot' : 'comparison PASS'}: ${JSON.stringify(summary)}\n`,
    );
  } finally {
    storage.onModuleDestroy();
    await db.$disconnect();
  }
}
void main().catch(() => {
  process.stderr.write(
    'Persistence verification failed; inspect local data without exposing credentials.\n',
  );
  process.exitCode = 1;
});
