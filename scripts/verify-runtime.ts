import 'dotenv/config';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { parseAdminSeedEnvironment } from '../src/config/env';
import { runProcess } from '../src/workers/video-processing/process';

async function main() {
  const base = process.env.PUBLIC_API_URL;
  if (base !== 'http://localhost:3000')
    throw new Error('Live smoke is restricted to the dedicated localhost:3000 Academy API');
  const origin = process.env.CORS_ORIGINS?.split(',')[0];
  if (!origin) throw new Error('Set the local allowed Origin');
  const adminEnv = parseAdminSeedEnvironment(process.env);
  const credentials = {
    phone: adminEnv.phone,
    password: adminEnv.password,
  };
  const results: { check: string; status: 'PASS'; httpStatus?: number }[] = [];
  const pass = (check: string, httpStatus?: number) => {
    results.push({ check, status: 'PASS', httpStatus });
    process.stdout.write(`${check}: PASS\n`);
  };
  async function call(
    path: string,
    method = 'GET',
    body?: unknown,
    token?: string,
    expected = 200,
  ) {
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        Origin: origin!,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, expected, `${method} ${path}: unexpected HTTP status`);
    return response;
  }
  async function json<T>(response: Response) {
    return ((await response.json()) as { data: T }).data;
  }
  await call('/health');
  pass('live liveness', 200);
  await call('/ready');
  pass('live PostgreSQL/queue/MinIO readiness', 200);
  const swagger = await fetch(`${base}/api/docs`);
  assert.equal(swagger.status, 200);
  assert.match(await swagger.text(), /Swagger UI/);
  pass('Swagger UI', 200);
  const openapi = await fetch(`${base}/api/docs-json`);
  assert.equal(openapi.status, 200);
  const document = (await openapi.json()) as { paths: Record<string, unknown> };
  assert.equal(Object.keys(document.paths).length, 39);
  pass('live OpenAPI JSON', 200);
  const preflight = await fetch(`${base}/api/v1/auth/login`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  pass('frontend credentialed CORS');
  const adminLogin = await call('/auth/login', 'POST', credentials);
  assert(
    adminLogin.headers
      .getSetCookie()
      .some(
        (value) =>
          value.startsWith('refresh=') &&
          value.includes('HttpOnly') &&
          value.includes('SameSite=Strict'),
      ),
  );
  const admin = await json<{ accessToken: string }>(adminLogin);
  pass('admin login and scoped HttpOnly refresh cookie');
  await call('/admin/dashboard', 'GET', undefined, admin.accessToken);
  pass('protected admin API');
  const created = { users: [] as string[], lessons: [] as string[], categories: [] as string[] };
  try {
    const category = await json<{ id: string }>(
      await call(
        '/admin/categories',
        'POST',
        { title: `Runtime verification ${new Date().toISOString()}`, status: 'PUBLISHED' },
        admin.accessToken,
        201,
      ),
    );
    pass('category create');
    created.categories.push(category.id);
    await mkdir('tmp/runtime', { recursive: true });
    const file = resolve('tmp/runtime/verification.mp4');
    await runProcess(
      process.env.FFMPEG_PATH ?? 'ffmpeg',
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
      30000,
    );
    const video = await readFile(file);
    const upload = await json<{ id: string }>(
      await call(
        '/admin/media/uploads',
        'POST',
        {
          fileName: 'verification.mp4',
          mimeType: 'video/mp4',
          sizeBytes: video.length,
          kind: 'VIDEO',
        },
        admin.accessToken,
        201,
      ),
    );
    const part = await json<{ url: string }>(
      await call(
        `/admin/media/uploads/${upload.id}/parts`,
        'POST',
        { partNumber: 1 },
        admin.accessToken,
      ),
    );
    assert((await fetch(part.url, { method: 'PUT', body: new Uint8Array(video) })).ok);
    pass('real private multipart upload');
    await call(`/admin/media/uploads/${upload.id}/complete`, 'POST', undefined, admin.accessToken);
    pass('upload completion and durable queue dispatch');
    let media: { processingStatus: string; durationSeconds: number } | undefined;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      media = await json(
        await call(`/admin/media/${upload.id}/status`, 'GET', undefined, admin.accessToken),
      );
      if (media?.processingStatus === 'READY') break;
      if (media?.processingStatus === 'FAILED')
        throw new Error('Real worker rejected the verification video');
      await new Promise((done) => setTimeout(done, 300));
    }
    assert.equal(media?.processingStatus, 'READY');
    assert(media.durationSeconds > 0);
    pass('BullMQ FFmpeg worker, duration and READY HLS');
    const lesson = await json<{ id: string }>(
      await call(
        `/admin/categories/${category.id}/lessons`,
        'POST',
        { title: 'Real runtime verification', mediaAssetId: upload.id, status: 'PUBLISHED' },
        admin.accessToken,
        201,
      ),
    );
    pass('lesson publish');
    created.lessons.push(lesson.id);
    const userPassword = randomBytes(32).toString('base64url');
    const userPhone = `+99893${String(Date.now() % 10_000_000).padStart(7, '0')}`;
    const user = await json<{ id: string }>(
      await call(
        '/admin/users',
        'POST',
        {
          firstName: 'Runtime',
          lastName: 'Verification',
          phone: userPhone,
          password: userPassword,
        },
        admin.accessToken,
        201,
      ),
    );
    pass('real user creation');
    created.users.push(user.id);
    const userLogin = await json<{ accessToken: string }>(
      await call('/auth/login', 'POST', { phone: userPhone, password: userPassword }),
    );
    pass('USER login');
    await call(`/learning/lessons/${lesson.id}`, 'GET', undefined, userLogin.accessToken, 404);
    await call(
      `/learning/lessons/${lesson.id}/playback`,
      'POST',
      undefined,
      userLogin.accessToken,
      404,
    );
    pass('known lesson ID and playback denied without grant');
    await call(
      `/admin/users/${user.id}/access`,
      'PUT',
      { version: 0, accessMode: 'SELECTED', categoryIds: [], lessonIds: [lesson.id] },
      admin.accessToken,
    );
    pass('individual lesson grant');
    await call(`/learning/lessons/${lesson.id}`, 'GET', undefined, userLogin.accessToken);
    pass('protected learning API');
    const thumbnail = await call(
      `/learning/lessons/${lesson.id}/thumbnail`,
      'GET',
      undefined,
      userLogin.accessToken,
    );
    const thumbnailBytes = Buffer.from(await thumbnail.arrayBuffer());
    assert(thumbnailBytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])));
    pass('real JPEG thumbnail');
    const playback = await json<{ url: string }>(
      await call(
        `/learning/lessons/${lesson.id}/playback`,
        'POST',
        undefined,
        userLogin.accessToken,
      ),
    );
    const manifestResponse = await fetch(playback.url);
    assert.equal(manifestResponse.status, 200);
    const manifest = await manifestResponse.text();
    assert.match(manifest, /#EXTM3U/);
    const segment = manifest.split('\n').find((value) => value.startsWith('segment-'));
    assert(segment);
    const segmentUrl = new URL(segment, playback.url);
    const segmentResponse = await fetch(segmentUrl);
    assert.equal(segmentResponse.status, 200);
    assert((await segmentResponse.arrayBuffer()).byteLength > 0);
    pass('authorized signed HLS manifest and segment');
    const unsigned = new URL(segmentUrl);
    unsigned.search = '';
    assert.equal((await fetch(unsigned)).status, 401);
    pass('unsigned HLS segment rejected');
    await call(
      `/learning/lessons/${lesson.id}/progress`,
      'PUT',
      { watchedSeconds: 1 },
      userLogin.accessToken,
    );
    pass('owned progress update');
    await call(
      `/admin/users/${user.id}/access`,
      'PUT',
      { version: 1, accessMode: 'SELECTED', categoryIds: [], lessonIds: [] },
      admin.accessToken,
    );
    assert.equal((await fetch(segmentUrl)).status, 404);
    await call(
      `/learning/lessons/${lesson.id}/playback`,
      'POST',
      undefined,
      userLogin.accessToken,
      404,
    );
    pass('revoke denies existing segment credential and new playback');
    await writeFile(
      'tmp/runtime/runtime-verification.json',
      JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2),
    );
    process.stdout.write(
      'Live runtime evidence saved without tokens or passwords. Owned verification records are archived.\n',
    );
  } finally {
    for (const id of created.users)
      await call(`/admin/users/${id}`, 'DELETE', undefined, admin.accessToken);
    for (const id of created.lessons)
      await call(`/admin/lessons/${id}`, 'DELETE', undefined, admin.accessToken);
    for (const id of created.categories)
      await call(`/admin/categories/${id}`, 'DELETE', undefined, admin.accessToken);
  }
}
void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Runtime verification failed'}\n`,
  );
  process.exit(1);
});
