import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'bullmq';
import { Harness, harness } from '../helpers/harness';
import { processAsset, runProcess } from '../../src/workers/video-processing/process';

describe('Real MinIO / Redis / FFmpeg video lifecycle', () => {
  let h: Harness;
  let directory: string;
  let worker: Worker;
  beforeAll(async () => {
    h = await harness();
    directory = await mkdtemp(join(tmpdir(), 'academy-e2e-'));
    worker = new Worker<{ assetId: string; attempt: number }>(
      'video-processing',
      async (job) =>
        processAsset(h.db, h.storage, h.env, job.data.assetId, job.data.attempt, async (n) => {
          await job.updateProgress(n);
        }),
      { prefix: h.env.REDIS_PREFIX, connection: { url: h.env.REDIS_URL }, concurrency: 1 },
    );
    worker.on('error', () => undefined);
    await worker.waitUntilReady();
  });
  afterAll(async () => {
    await worker?.close();
    await h?.app.close();
    if (directory) await rm(directory, { force: true, recursive: true });
  });
  async function upload(body: Buffer, kind: 'VIDEO' | 'COVER' = 'VIDEO') {
    const created = await h.api
      .post('/api/v1/admin/media/uploads')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({
        fileName: kind === 'VIDEO' ? 'test.mp4' : 'test.png',
        mimeType: kind === 'VIDEO' ? 'video/mp4' : 'image/png',
        kind,
        sizeBytes: body.length,
      })
      .expect(201);
    const id = created.body.data.id as string;
    const part = await h.api
      .post(`/api/v1/admin/media/uploads/${id}/parts`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ partNumber: 1 })
      .expect(200);
    const result = await fetch(part.body.data.url as string, {
      method: 'PUT',
      body: new Uint8Array(body),
    });
    expect(result.ok).toBe(true);
    const status = await h.api
      .get(`/api/v1/admin/media/${id}/status`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(status.body.data.uploadedBytes).toBe(body.length);
    await h.api
      .post(`/api/v1/admin/media/uploads/${id}/complete`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    return id;
  }
  async function until(id: string, target: 'READY' | 'FAILED') {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const row = await h.db.mediaAsset.findUniqueOrThrow({ where: { id } });
      if (row.processingStatus === target) return row;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Media ${id} did not reach ${target}`);
  }
  test('upload processes to private HLS; revoke invalidates issued segment token', async () => {
    const file = join(directory, 'fixture.mp4');
    await runProcess(
      h.env.FFMPEG_PATH,
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=160x120:rate=12',
        '-t',
        '2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-y',
        file,
      ],
      15000,
    );
    const body = await readFile(file);
    const id = await upload(body);
    const asset = await until(id, 'READY');
    expect(asset.durationSeconds).toBeGreaterThan(0);
    expect(asset.checksum).toHaveLength(64);
    const lesson = await h.api
      .post(`/api/v1/admin/categories/${h.category.id}/lessons`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ title: 'Processed video', mediaAssetId: id, status: 'PUBLISHED' })
      .expect(201);
    const lessonId = lesson.body.data.id as string;
    await h.db.lesson.update({ where: { id: lessonId }, data: { status: 'DRAFT' } });
    await h.api
      .get(`/api/v1/admin/lessons/${lessonId}/thumbnail`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .get(`/api/v1/admin/lessons/${lessonId}/thumbnail`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(403);
    await h.api
      .get(`/api/v1/learning/lessons/${lessonId}/thumbnail`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
    const preview = await h.api
      .post(`/api/v1/admin/lessons/${lessonId}/playback`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    const previewUrl = new URL(preview.body.data.url as string);
    await h.api.get(previewUrl.pathname + previewUrl.search).expect(200);
    await h.db.lesson.update({ where: { id: lessonId }, data: { status: 'PUBLISHED' } });
    await h.api
      .put(`/api/v1/admin/users/${h.user.id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ version: 0, accessMode: 'SELECTED', categoryIds: [], lessonIds: [lessonId] })
      .expect(200);
    const issued = await h.api
      .post(`/api/v1/learning/lessons/${lessonId}/playback`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    const url = new URL(issued.body.data.url as string);
    await h.api
      .get(`/api/v1/learning/lessons/${lessonId}/thumbnail`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    const manifest = await h.api.get(url.pathname + url.search).expect(200);
    expect(manifest.text).toContain('#EXTM3U');
    const segment = manifest.text.split('\n').find((line) => line.startsWith('segment-'))!;
    const segmentPath = `/api/v1/playback/${lessonId}/${segment}`;
    await h.api.get(segmentPath).expect(200);
    await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', h.origin)
      .set('Cookie', h.userTokens.cookies)
      .set('X-CSRF-Token', h.userTokens.csrf)
      .expect(200);
    // A second tab's refresh must not interrupt already authorized HLS.
    await h.api.get(segmentPath).expect(200);
    const unsigned = await fetch(`${h.env.S3_ENDPOINT}/${h.env.S3_BUCKET}/${asset.playbackKey}`);
    expect(unsigned.status).toBe(403);
    await h.api
      .put(`/api/v1/admin/users/${h.user.id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ version: 1, accessMode: 'SELECTED', categoryIds: [], lessonIds: [] })
      .expect(200);
    await h.api.get(segmentPath).expect(404);
    await h.api
      .post(`/api/v1/learning/lessons/${lessonId}/playback`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
    await h.db.lesson.delete({ where: { id: lessonId } });
    await h.storage.removePrefix(`media/${id}/`);
  });
  test('replacement preserves current media until READY and swaps atomically', async () => {
    await worker.pause();
    const file = join(directory, 'replacement.mp4');
    await runProcess(
      h.env.FFMPEG_PATH,
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=blue:size=160x120:rate=12',
        '-t',
        '1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-y',
        file,
      ],
      15000,
    );
    const id = await upload(await readFile(file));
    await h.api
      .patch(`/api/v1/admin/lessons/${h.first.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ mediaAssetId: id })
      .expect(200);
    const pending = await h.db.lesson.findUniqueOrThrow({ where: { id: h.first.id } });
    expect(pending.mediaAssetId).toBe(h.first.mediaAssetId);
    expect(pending.pendingMediaAssetId).toBe(id);
    await worker.resume();
    await until(id, 'READY');
    const swapped = await h.db.lesson.findUniqueOrThrow({ where: { id: h.first.id } });
    expect(swapped.mediaAssetId).toBe(id);
    expect(swapped.pendingMediaAssetId).toBeNull();
    await h.storage.removePrefix(`media/${id}/`);
  });
  test('invalid signature fails and manual retry enqueues a new attempt', async () => {
    const id = await upload(Buffer.from('MZ this is not a video file'));
    await until(id, 'FAILED');
    // Pause delayed retries; jobs from an older attempt must become harmless no-ops.
    await worker.pause();
    const before = await h.db.mediaAsset.findUniqueOrThrow({ where: { id } });
    await h.api
      .post(`/api/v1/admin/media/${id}/retry`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    const after = await h.db.mediaAsset.findUniqueOrThrow({ where: { id } });
    expect(after.processingAttempt).toBe(before.processingAttempt + 1);
    await worker.resume();
    await until(id, 'FAILED');
    await h.storage.removePrefix(`media/${id}/`);
  });
  test('cancellation aborts multipart storage authorization and cannot complete an upload', async () => {
    const body = Buffer.alloc(32, 1);
    const created = await h.api
      .post('/api/v1/admin/media/uploads')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ fileName: 'cancelled.mp4', mimeType: 'video/mp4', sizeBytes: body.length })
      .expect(201);
    const id = created.body.data.id as string;
    const part = await h.api
      .post(`/api/v1/admin/media/uploads/${id}/parts`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ partNumber: 1 })
      .expect(200);
    await h.api
      .delete(`/api/v1/admin/media/uploads/${id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    const rejected = await fetch(part.body.data.url as string, {
      method: 'PUT',
      body: new Uint8Array(body),
    });
    expect(rejected.ok).toBe(false);
    const complete = await h.api
      .post(`/api/v1/admin/media/uploads/${id}/complete`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(complete.body.data.processingStatus).toBe('FAILED');
    const asset = await h.db.mediaAsset.findUniqueOrThrow({ where: { id } });
    expect(asset.uploadedAt).toBeNull();
    expect(asset.playbackKey).toBeNull();
  });
  test('admin can preview a real cover on an empty draft category without exposing it to learners', async () => {
    const file = join(directory, 'cover.png');
    await runProcess(
      h.env.FFMPEG_PATH,
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=teal:s=320x180',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-y',
        file,
      ],
      15000,
    );
    const id = await upload(await readFile(file), 'COVER');
    await until(id, 'READY');
    const category = await h.api
      .post('/api/v1/admin/categories')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ title: 'Empty draft with cover', coverAssetId: id })
      .expect(201);
    const categoryId = category.body.data.id as string;
    try {
      await h.api
        .get(`/api/v1/admin/categories/${categoryId}/cover`)
        .auth(h.adminTokens.access, { type: 'bearer' })
        .expect(200);
      await h.api
        .get(`/api/v1/admin/categories/${categoryId}/cover`)
        .auth(h.userTokens.access, { type: 'bearer' })
        .expect(403);
      await h.api
        .get(`/api/v1/learning/categories/${categoryId}/cover`)
        .auth(h.userTokens.access, { type: 'bearer' })
        .expect(404);
      await h.db.category.update({ where: { id: categoryId }, data: { status: 'PUBLISHED' } });
      await h.db.lesson.update({ where: { id: h.first.id }, data: { categoryId } });
      await h.db.userCategoryAccess.create({
        data: { userId: h.user.id, categoryId, grantedBy: h.admin.id },
      });
      await h.api
        .get(`/api/v1/learning/categories/${categoryId}/cover`)
        .auth(h.userTokens.access, { type: 'bearer' })
        .expect(200);
    } finally {
      await h.db.lesson.update({ where: { id: h.first.id }, data: { categoryId: h.category.id } });
      await h.db.category.delete({ where: { id: categoryId } });
      await h.storage.removePrefix(`media/${id}/`);
    }
  });
});
