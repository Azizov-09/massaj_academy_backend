import 'reflect-metadata';
import 'dotenv/config';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';
import { z } from 'zod';
import { parseEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { hashPassword } from '../src/common/utils/security';
import { runProcess } from '../src/workers/video-processing/process';
import { assertDemoDatabase } from './lib/demo-safety';

const file = resolve('tmp/runtime/demo-credentials.json');
const account = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  password: z.string(),
});
const manifestSchema = z.object({
  version: z.literal(1),
  runId: z.uuid(),
  admin: account,
  users: z.array(account).length(20),
  categories: z.array(z.object({ id: z.uuid(), title: z.string() })).length(6),
  lessons: z.array(z.object({ id: z.uuid(), title: z.string(), categoryId: z.uuid() })).length(18),
});
type Manifest = z.infer<typeof manifestSchema>;
const titles = [
  'Oyoq massaji',
  'Qo‘l massaji',
  'Bel massaji',
  'Bo‘yin massaji',
  'Yuz massaji',
  'Umumiy massaj asoslari',
];
const lessons = [
  ['Oyoq panjasi massaji', 'Tovon massaji', 'Boldir massaji'],
  ['Barmoqlar massaji', 'Kaft massaji', 'Bilak massaji'],
  ['Bel massajiga kirish', 'Bel massaji texnikalari', 'Mashg‘ulotni yakunlash'],
  ['Bo‘yin anatomiyasiga kirish', 'Bo‘yin mashqlari', 'Bo‘shashtirish usullari'],
  ['Yuz parvarishiga kirish', 'Yuz mashqlari', 'Mashg‘ulotni yakunlash'],
  ['Massaj asoslariga kirish', 'Xavfsizlik asoslari', 'Amaliy mashg‘ulot'],
];
const names = [
  'DEMO_USER_ALL',
  'DEMO_USER_CATEGORY',
  'DEMO_USER_LESSON',
  'DEMO_USER_EMPTY',
  'DEMO_USER_BLOCKED',
  'DEMO_USER_ARCHIVED',
  'DEMO_USER_MULTIPLE',
  'DEMO_USER_MIXED',
];
const description = 'DEMO: sun’iy sinov kontenti. Tibbiy ta’lim yoki davolash materiali emas.';
const ownership = (m: Manifest) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        runId: m.runId,
        admin: [m.admin.id, m.admin.phone],
        users: m.users.map((a) => [a.id, a.phone]),
        categories: m.categories.map((c) => c.id),
        lessons: m.lessons.map((l) => [l.id, l.categoryId]),
      }),
    )
    .digest('hex');

async function main() {
  assertDemoDatabase(process.env);
  const env = parseEnvironment(process.env);
  const lock = new Client({ connectionString: env.DATABASE_URL });
  const db = new PrismaService(env);
  await lock.connect();
  let locked = false;
  try {
    const directory = await lock.query<{ data_directory: string }>('SHOW data_directory');
    assertDemoDatabase(process.env, directory.rows[0]?.data_directory);
    const result = await lock.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(7613306) AS locked',
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) throw new Error('Another demo command is running');
    await db.$connect();
    await mkdir(resolve('tmp/runtime'), { recursive: true });
    let manifest: Manifest;
    try {
      manifest = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      if (process.argv.includes('--cleanup')) throw new Error('No demo registry exists');
      const categories = titles.map((title) => ({ id: randomUUID(), title }));
      const phones = new Set<string>();
      async function newAccount(name: string) {
        let phone: string;
        do {
          phone = '+99899' + randomBytes(4).readUInt32BE().toString().padStart(7, '0').slice(-7);
        } while (phones.has(phone) || (await db.user.findUnique({ where: { phone } })));
        phones.add(phone);
        return {
          id: randomUUID(),
          name,
          phone,
          password: randomBytes(32).toString('base64url') + 'Aa1!',
        };
      }
      const users = [];
      for (let i = 0; i < 20; i++) users.push(await newAccount(names[i] ?? `DEMO_USER_${i + 1}`));
      manifest = {
        version: 1,
        runId: randomUUID(),
        admin: await newAccount('DEMO_ADMIN'),
        users,
        categories,
        lessons: categories.flatMap((category, i) =>
          lessons[i]!.map((title) => ({ id: randomUUID(), title, categoryId: category.id })),
        ),
      };
      // Persist recovery credentials before the first database mutation. Never overwrite credentials.
      await writeFile(file, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    const m = manifest;
    const registry = await db.auditLog.findUnique({ where: { id: m.runId } });
    if (
      registry &&
      (registry.action !== 'DEMO_SEED_OWNERSHIP' ||
        (registry.sanitizedMetadata as { digest?: string }).digest !== ownership(m))
    ) {
      throw new Error('Registry ownership mismatch; no records changed');
    }
    if (!registry) {
      if (process.argv.includes('--cleanup'))
        throw new Error('Uncommitted registry: no owned records to clean');
      await db.$transaction(
        async (tx) => {
          await tx.user.create({
            data: {
              id: m.admin.id,
              firstName: m.admin.name,
              lastName: 'Sinov',
              phone: m.admin.phone,
              passwordHash: await hashPassword(m.admin.password),
              role: 'ADMIN',
              accessMode: 'ALL',
            },
          });
          await tx.auditLog.create({
            data: {
              id: m.runId,
              actorId: m.admin.id,
              action: 'DEMO_SEED_OWNERSHIP',
              entityType: 'DemoSeed',
              entityId: m.runId,
              sanitizedMetadata: { digest: ownership(m) },
            },
          });
        },
        { timeout: 15000 },
      );
    }
    const existingAdmin = await db.user.findUniqueOrThrow({ where: { id: m.admin.id } });
    if (existingAdmin.role !== 'ADMIN' || existingAdmin.phone !== m.admin.phone)
      throw new Error('Demo administrator identity mismatch');
    const userIds = m.users.map((u) => u.id);
    const categoryIds = m.categories.map((c) => c.id);
    const lessonIds = m.lessons.map((l) => l.id);
    if (process.argv.includes('--cleanup')) {
      // Default project deletion is archival: preserve audit history and other users' progress/grants.
      await db.$transaction(async (tx) => {
        await tx.lesson.updateMany({
          where: { id: { in: lessonIds } },
          data: { deletedAt: new Date(), status: 'DRAFT', pendingMediaAssetId: null },
        });
        await tx.category.updateMany({
          where: { id: { in: categoryIds } },
          data: { deletedAt: new Date(), status: 'DRAFT' },
        });
        await tx.user.updateMany({
          where: { id: { in: [...userIds, m.admin.id] } },
          data: { status: 'ARCHIVED', deletedAt: new Date() },
        });
        await tx.refreshSession.updateMany({
          where: { userId: { in: [...userIds, m.admin.id] }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            actorId: m.admin.id,
            action: 'DEMO_SEED_CLEANUP',
            entityType: 'DemoSeed',
            entityId: m.runId,
          },
        });
      });
      await rename(file, resolve(`tmp/runtime/demo-credentials.archived-${m.runId}.json`));
      process.stdout.write(
        'Archived only registered demo accounts and content; audit/progress/media retained safely.\n',
      );
      return;
    }
    if (existingAdmin.deletedAt || existingAdmin.status !== 'ACTIVE')
      throw new Error('Demo administrator is inactive; use cleanup before creating another set');
    const completed = await db.auditLog.findFirst({
      where: { action: 'DEMO_SEED_COMPLETE', entityId: m.runId },
    });
    if (completed) {
      const counts = await Promise.all([
        db.user.count({ where: { id: { in: userIds } } }),
        db.category.count({ where: { id: { in: categoryIds } } }),
        db.lesson.count({ where: { id: { in: lessonIds } } }),
      ]);
      if (counts.join(',') !== '20,6,18')
        throw new Error(
          'Completed seed was modified; refusing automatic recreation or password resets',
        );
      process.stdout.write(
        'Demo seed unchanged: 20 users, 6 categories, 18 lessons. No passwords reset.\n',
      );
      return;
    }
    // Staged assets are private and have no lesson references until the final atomic content transaction.
    const api = env.PUBLIC_API_URL + '/api/v1';
    const origin = env.CORS_ORIGINS.split(',')[0]!;
    let access = '';
    async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
      const response = await fetch(api + path, {
        method,
        signal: AbortSignal.timeout(30000),
        headers: {
          Origin: origin,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(access ? { Authorization: 'Bearer ' + access } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error(`Demo API ${method} ${path} returned ${response.status}`);
      return ((await response.json()) as { data: T }).data;
    }
    access = (
      await call<{ accessToken: string }>('/auth/login', 'POST', {
        phone: m.admin.phone,
        password: m.admin.password,
      })
    ).accessToken;
    const assetIds: string[] = [];
    for (let i = 0; i < 18; i++) {
      const name = `demo-${m.runId}-${i}.mp4`;
      let asset = await db.mediaAsset.findFirst({
        where: { ownerId: m.admin.id, originalFileName: name, cleanupAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!asset || (asset.processingStatus === 'FAILED' && !asset.uploadedAt)) {
        const fixture = resolve(`tmp/runtime/demo-fixture-${i % 3}.mp4`);
        await runProcess(
          env.FFMPEG_PATH,
          [
            '-nostdin',
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            `testsrc2=size=640x360:rate=24`,
            '-f',
            'lavfi',
            '-i',
            `sine=frequency=${440 + (i % 3) * 220}:sample_rate=44100`,
            '-t',
            `${9 + (i % 3)}`,
            '-c:v',
            'libx264',
            '-threads',
            '2',
            '-preset',
            'ultrafast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-y',
            fixture,
          ],
          60000,
        );
        const bytes = await readFile(fixture);
        const created = await call<{ id: string; partSize: number }>(
          '/admin/media/uploads',
          'POST',
          { fileName: name, mimeType: 'video/mp4', kind: 'VIDEO', sizeBytes: bytes.length },
        );
        asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: created.id } });
      }
      if (asset.processingStatus === 'UPLOADING') {
        const fixture = resolve(`tmp/runtime/demo-fixture-${i % 3}.mp4`);
        const bytes = await readFile(fixture);
        const status = await call<{ partSize: number; parts: { partNumber: number }[] }>(
          `/admin/media/${asset.id}/status`,
        );
        for (let partNumber = 1; (partNumber - 1) * status.partSize < bytes.length; partNumber++) {
          if (status.parts.some((p) => p.partNumber === partNumber)) continue;
          const part = await call<{ url: string }>(
            `/admin/media/uploads/${asset.id}/parts`,
            'POST',
            { partNumber },
          );
          const response = await fetch(part.url, {
            method: 'PUT',
            body: bytes.subarray((partNumber - 1) * status.partSize, partNumber * status.partSize),
            signal: AbortSignal.timeout(60000),
          });
          if (!response.ok) throw new Error('Demo private multipart upload failed');
        }
        await call(`/admin/media/uploads/${asset.id}/complete`, 'POST');
      } else if (asset.processingStatus === 'FAILED')
        await call(`/admin/media/${asset.id}/retry`, 'POST');
      const deadline = Date.now() + 120000;
      while (true) {
        asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } });
        if (asset.processingStatus === 'READY') break;
        if (asset.processingStatus === 'FAILED' || Date.now() > deadline)
          throw new Error(
            'Demo video processing failed or timed out; rerun resumes private staging',
          );
        await delay(1000);
      }
      if (!asset.playbackKey || !asset.thumbnailKey || !asset.durationSeconds || !asset.checksum)
        throw new Error('Incomplete processed media');
      assetIds.push(asset.id);
      process.stdout.write(`Real demo video ${i + 1}/18 READY\n`);
    }
    const hashes: string[] = [];
    for (const user of m.users) hashes.push(await hashPassword(user.password));
    await db.$transaction(
      async (tx) => {
        for (const [i, user] of m.users.entries())
          await tx.user.create({
            data: {
              id: user.id,
              firstName: user.name,
              lastName: 'Sinov',
              phone: user.phone,
              passwordHash: hashes[i]!,
              role: 'USER',
              status: i === 4 ? 'BLOCKED' : i === 5 ? 'ARCHIVED' : 'ACTIVE',
              accessMode: i === 0 ? 'ALL' : 'SELECTED',
            },
          });
        for (const [i, category] of m.categories.entries())
          await tx.category.create({
            data: { ...category, description, status: 'PUBLISHED', sortOrder: i },
          });
        for (const [i, lesson] of m.lessons.entries())
          await tx.lesson.create({
            data: {
              ...lesson,
              description,
              mediaAssetId: assetIds[i]!,
              status: 'PUBLISHED',
              sortOrder: i % 3,
            },
          });
        for (const [i, user] of m.users.entries()) {
          const categories =
            i === 1
              ? [categoryIds[0]!]
              : i === 6
                ? categoryIds.slice(0, 2)
                : i === 7
                  ? [categoryIds[2]!]
                  : [];
          const selections =
            i === 2
              ? [lessonIds[0]!]
              : i === 7
                ? [lessonIds[12]!]
                : i >= 8
                  ? [lessonIds[(i - 8) % 18]!]
                  : [];
          if (categories.length)
            await tx.userCategoryAccess.createMany({
              data: categories.map((categoryId) => ({
                userId: user.id,
                categoryId,
                grantedBy: m.admin.id,
              })),
            });
          if (selections.length)
            await tx.userLessonAccess.createMany({
              data: selections.map((lessonId) => ({
                userId: user.id,
                lessonId,
                grantedBy: m.admin.id,
              })),
            });
        }
        await tx.auditLog.create({
          data: {
            actorId: m.admin.id,
            action: 'DEMO_SEED_COMPLETE',
            entityType: 'DemoSeed',
            entityId: m.runId,
            sanitizedMetadata: { users: 20, categories: 6, lessons: 18 },
          },
        });
      },
      { timeout: 30000 },
    );
    process.stdout.write(
      'Demo seed committed: 1 isolated admin, 20 users, 6 categories, 18 real HLS lessons. Credentials: tmp/runtime/demo-credentials.json\n',
    );
  } finally {
    await db.$disconnect();
    if (locked) await lock.query('SELECT pg_advisory_unlock(7613306)');
    await lock.end();
  }
}
void main().catch((error: unknown) => {
  // Diagnostic messages contain no credentials or signed URLs. Original errors may contain them.
  process.stderr.write(
    error instanceof Error && error.message.startsWith('Demo')
      ? error.message + '\n'
      : 'Demo command failed; owned private staging is recoverable by rerunning.\n',
  );
  process.exitCode = 1;
});
