import { randomUUID } from 'node:crypto';
import { Harness, harness, resetRateLimits } from '../helpers/harness';

describe('Real API security regressions', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(async () => {
    await h?.app.close();
  });
  beforeEach(async () => {
    await resetRateLimits(h);
    await h.db.user.update({
      where: { id: h.user.id },
      data: {
        status: 'ACTIVE',
        deletedAt: null,
        passwordHash: h.user.passwordHash,
        accessMode: 'SELECTED',
        accessVersion: 0,
      },
    });
    await h.db.userCategoryAccess.deleteMany();
    await h.db.userLessonAccess.deleteMany();
    await h.db.category.update({
      where: { id: h.category.id },
      data: { status: 'PUBLISHED', deletedAt: null },
    });
    h.userTokens = await h.login(h.user.phone);
    h.adminTokens = await h.login();
    await resetRateLimits(h);
  });
  const grant = (categoryIds: string[] = [], lessonIds: string[] = [], accessMode = 'SELECTED') =>
    h.api
      .put(`/api/v1/admin/users/${h.user.id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ version: 0, accessMode, categoryIds, lessonIds });
  test('admin and USER login with normalized phones', async () => {
    const admin = await h.login('90 123 45 67');
    const user = await h.login('911234567');
    await h.api.get('/api/v1/auth/me').auth(admin.access, { type: 'bearer' }).expect(200);
    await h.api.get('/api/v1/auth/me').auth(user.access, { type: 'bearer' }).expect(200);
  });
  test('wrong password is rejected without identity details', async () => {
    await h.api
      .post('/api/v1/auth/login')
      .set('Origin', h.origin)
      .send({ phone: h.user.phone, password: 'wrong' })
      .expect(401);
  });
  test('changing a login phone revokes access and refresh sessions', async () => {
    try {
      await h.api
        .patch(`/api/v1/admin/users/${h.user.id}`)
        .auth(h.adminTokens.access, { type: 'bearer' })
        .send({ phone: '+998931234568' })
        .expect(200);
      await h.api.get('/api/v1/auth/me').auth(h.userTokens.access, { type: 'bearer' }).expect(401);
      await h.api
        .post('/api/v1/auth/refresh')
        .set('Origin', h.origin)
        .set('Cookie', h.userTokens.cookies)
        .set('X-CSRF-Token', h.userTokens.csrf)
        .expect(401);
    } finally {
      await h.db.user.update({ where: { id: h.user.id }, data: { phone: h.user.phone } });
    }
  });
  test('equivalent phone normalization preserves a valid session', async () => {
    await h.api
      .patch(`/api/v1/admin/users/${h.user.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ phone: '91 123 45 67' })
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(h.userTokens.access, { type: 'bearer' }).expect(200);
  });
  test('normalized duplicate phone is rejected', async () => {
    await h.api
      .post('/api/v1/admin/users')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ firstName: 'A', lastName: 'B', phone: '91 123 45 67', password: h.password })
      .expect(409);
  });
  test('user filters include matches beyond the first 50 records and paginate the filtered count', async () => {
    const ids = Array.from({ length: 53 }, () => randomUUID());
    try {
      await h.db.user.createMany({
        data: ids.map((id, i) => ({
          id,
          firstName: 'AuditFilter',
          lastName: 'Fixture',
          phone: '+99894' + String(i).padStart(7, '0'),
          passwordHash: h.user.passwordHash,
          status: i >= 51 ? 'BLOCKED' : 'ACTIVE',
          accessMode: i >= 51 ? 'ALL' : 'SELECTED',
          createdAt: new Date(2000, 0, i + 1),
        })),
      });
      const result = await h.api
        .get('/api/v1/admin/users')
        .query({ status: 'BLOCKED', accessMode: 'ALL', search: 'AuditFilter', limit: 1, page: 2 })
        .auth(h.adminTokens.access, { type: 'bearer' })
        .expect(200);
      expect(result.body.meta).toEqual({ total: 2, limit: 1, page: 2 });
      expect(result.body.data.map((u: { id: string }) => u.id)).toEqual([ids[51]]);
      await h.api
        .get('/api/v1/admin/users?status=ADMIN')
        .auth(h.adminTokens.access, { type: 'bearer' })
        .expect(400);
    } finally {
      await h.db.user.deleteMany({ where: { id: { in: ids } } });
    }
  });
  test('blocked user cannot login or use old token', async () => {
    await h.api
      .patch(`/api/v1/admin/users/${h.user.id}/status`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ status: 'BLOCKED' })
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(h.userTokens.access, { type: 'bearer' }).expect(401);
    await h.api
      .post('/api/v1/auth/login')
      .set('Origin', h.origin)
      .send({ phone: h.user.phone, password: h.password })
      .expect(401);
  });
  test.each([
    '/admin/users',
    '/admin/categories',
    '/admin/dashboard',
    '/admin/settings',
    '/admin/audit-logs',
  ])('USER is denied %s', async (path) => {
    await h.api.get(`/api/v1${path}`).auth(h.userTokens.access, { type: 'bearer' }).expect(403);
  });
  test('no public registration endpoint exists', async () => {
    await h.api.post('/api/v1/auth/register').send({}).expect(404);
  });
  test('users cannot edit their own profile or password', async () => {
    await h.api
      .patch(`/api/v1/admin/users/${h.user.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .send({ firstName: 'Changed' })
      .expect(403);
    await h.api
      .patch('/api/v1/auth/change-password')
      .auth(h.userTokens.access, { type: 'bearer' })
      .send({ oldPassword: h.password, newPassword: h.password })
      .expect(403);
  });
  test('role escalation and mass assignment are rejected', async () => {
    await h.api
      .post('/api/v1/admin/users')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({
        firstName: 'A',
        lastName: 'B',
        phone: '+998931234567',
        password: h.password,
        role: 'ADMIN',
      })
      .expect(400);
    await h.api
      .patch(`/api/v1/admin/users/${h.admin.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ firstName: 'Tamper' })
      .expect(404);
  });
  test('no grant means no category, direct lesson or playback access', async () => {
    const response = await h.api
      .get('/api/v1/learning/categories')
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toHaveLength(0);
    await h.api
      .get(`/api/v1/learning/lessons/${h.first.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
    await h.api
      .post(`/api/v1/learning/lessons/${h.first.id}/playback`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('individual lesson access does not expose siblings', async () => {
    await grant([], [h.first.id]).expect(200);
    const response = await h.api
      .get(`/api/v1/learning/categories/${h.category.id}/lessons`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    expect(response.body.data.map((v: { id: string }) => v.id)).toEqual([h.first.id]);
    await h.api
      .get(`/api/v1/learning/lessons/${h.second.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('permission revoke applies on the next protected request', async () => {
    await grant([], [h.first.id]).expect(200);
    await h.api
      .get(`/api/v1/learning/lessons/${h.first.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .put(`/api/v1/admin/users/${h.user.id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ version: 1, accessMode: 'SELECTED', categoryIds: [], lessonIds: [] })
      .expect(200);
    await h.api
      .get(`/api/v1/learning/lessons/${h.first.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('deleting a category closes every child immediately', async () => {
    await grant([h.category.id]).expect(200);
    await h.api
      .delete(`/api/v1/admin/categories/${h.category.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .get(`/api/v1/learning/lessons/${h.first.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('processing media cannot be published', async () => {
    const lesson = await h.makeLesson(h.category.id, false, false);
    await h.api
      .patch(`/api/v1/admin/lessons/${lesson.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ status: 'PUBLISHED' })
      .expect(400);
  });
  test('password reset revokes old sessions', async () => {
    await h.api
      .patch(`/api/v1/admin/users/${h.user.id}/password`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ password: h.password })
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(h.userTokens.access, { type: 'bearer' }).expect(401);
  });
  test('refresh rotates and reuse revokes the whole family', async () => {
    const old = h.userTokens;
    const fresh = await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', h.origin)
      .set('Cookie', old.cookies)
      .set('X-CSRF-Token', old.csrf)
      .expect(200);
    await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', h.origin)
      .set('Cookie', old.cookies)
      .set('X-CSRF-Token', old.csrf)
      .expect(401);
    await h.api
      .get('/api/v1/auth/me')
      .auth(fresh.body.data.accessToken as string, { type: 'bearer' })
      .expect(401);
  });
  test('another tab can rotate without invalidating access, while logout revokes both tokens', async () => {
    const old = h.userTokens;
    const fresh = await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', h.origin)
      .set('Cookie', old.cookies)
      .set('X-CSRF-Token', old.csrf)
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(old.access, { type: 'bearer' }).expect(200);
    const cookies: unknown = fresh.headers['set-cookie'];
    if (!Array.isArray(cookies)) throw new Error('Refresh response did not set cookies');
    await h.api
      .post('/api/v1/auth/logout')
      .set('Origin', h.origin)
      .set('Cookie', cookies.map((cookie: string) => cookie.split(';')[0]!).join('; '))
      .set('X-CSRF-Token', fresh.body.data.csrfToken as string)
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(old.access, { type: 'bearer' }).expect(401);
    await h.api
      .get('/api/v1/auth/me')
      .auth(fresh.body.data.accessToken as string, { type: 'bearer' })
      .expect(401);
  });
  test('refresh rejects CSRF and untrusted origins', async () => {
    await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', h.origin)
      .set('Cookie', h.userTokens.cookies)
      .expect(403);
    await h.api
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', h.userTokens.cookies)
      .set('X-CSRF-Token', h.userTokens.csrf)
      .expect(403);
  });
  test('logout revokes access token too', async () => {
    await h.api
      .post('/api/v1/auth/logout')
      .set('Origin', h.origin)
      .set('Cookie', h.userTokens.cookies)
      .set('X-CSRF-Token', h.userTokens.csrf)
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(h.userTokens.access, { type: 'bearer' }).expect(401);
  });
  test('progress belongs to the authenticated user only', async () => {
    await grant([], [h.first.id]).expect(200);
    await h.api
      .put(`/api/v1/learning/lessons/${h.first.id}/progress`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .send({ watchedSeconds: 20, userId: h.admin.id })
      .expect(400);
    await h.api
      .put(`/api/v1/learning/lessons/${h.first.id}/progress`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .send({ watchedSeconds: 20 })
      .expect(200);
    expect(await h.db.lessonProgress.count({ where: { userId: h.admin.id } })).toBe(0);
  });
  test('unauthenticated HLS segments and arbitrary filenames are denied', async () => {
    await h.api.get(`/api/v1/playback/${h.first.id}/segment-000000.ts`).expect(401);
    await h.api.get(`/api/v1/playback/${h.first.id}/secrets.env?token=invalid`).expect(404);
    await h.api.get(`/api/v1/playback/${h.first.id}/index.m3u8?token=invalid`).expect(401);
  });
  test('serialized users and audit records exclude secrets', async () => {
    const response = await h.api
      .get('/api/v1/admin/users')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
    expect(JSON.stringify(response.body)).not.toContain(h.password);
    const logs = await h.api
      .get('/api/v1/admin/audit-logs')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(JSON.stringify(logs.body)).not.toContain(h.password);
    expect(JSON.stringify(logs.body)).not.toContain(h.userTokens.access);
  });
  test('unknown UUID does not reveal a different user resource', async () => {
    await h.api
      .get(`/api/v1/learning/lessons/${randomUUID()}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('admin password change requires current password', async () => {
    await h.api
      .patch('/api/v1/auth/change-password')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ oldPassword: 'incorrect', newPassword: h.password })
      .expect(403);
  });
  test('login brute force is bounded per account', async () => {
    for (let i = 0; i < 8; i++)
      await h.api
        .post('/api/v1/auth/login')
        .set('Origin', h.origin)
        .send({ phone: h.user.phone, password: 'incorrect' })
        .expect(401);
    await h.api
      .post('/api/v1/auth/login')
      .set('Origin', h.origin)
      .send({ phone: h.user.phone, password: h.password })
      .expect(429);
  });
  test('login rate limit also bounds attempts across multiple accounts', async () => {
    for (let i = 0; i < 10; i++)
      await h.api
        .post('/api/v1/auth/login')
        .set('Origin', h.origin)
        .send({ phone: `+99894123${String(i).padStart(4, '0')}`, password: 'incorrect' })
        .expect(401);
    await h.api
      .post('/api/v1/auth/login')
      .set('Origin', h.origin)
      .send({ phone: h.user.phone, password: h.password })
      .expect(429);
  });
});
