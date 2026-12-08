import { Harness, harness, resetRateLimits } from '../helpers/harness';
import { randomToken } from '../../src/common/utils/security';

describe('Real positive API contract and management regressions', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(async () => {
    await h?.app.close();
  });
  beforeEach(async () => {
    await resetRateLimits(h);
  });
  test('USER management creates, reads, edits, resets and archives without leaking secrets', async () => {
    const created = await h.api
      .post('/api/v1/admin/users')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({
        firstName: 'Contract',
        lastName: 'Learner',
        phone: '991234561',
        password: h.password,
      })
      .expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data.phone).toBe('+998991234561');
    expect(created.body.data.passwordHash).toBeUndefined();
    expect(created.body.data.role).toBe('USER');
    await h.api
      .get(`/api/v1/admin/users/${id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    const edited = await h.api
      .patch(`/api/v1/admin/users/${id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ firstName: 'Updated' })
      .expect(200);
    expect(edited.body.data.firstName).toBe('Updated');
    const access = await h.api
      .get(`/api/v1/admin/users/${id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(access.body.data).toEqual({
      accessMode: 'SELECTED',
      version: 0,
      categoryIds: [],
      lessonIds: [],
    });
    await h.api
      .patch(`/api/v1/admin/users/${id}/password`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ password: randomToken() })
      .expect(200);
    await h.api
      .delete(`/api/v1/admin/users/${id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect((await h.db.user.findUniqueOrThrow({ where: { id } })).status).toBe('ARCHIVED');
    await h.api
      .get(`/api/v1/admin/users/${id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(404);
  });
  test('category and lesson reads, updates and reorder persist with correct category boundaries', async () => {
    await h.api
      .get('/api/v1/admin/categories?limit=1&page=2')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .get(`/api/v1/admin/categories/${h.category.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .patch(`/api/v1/admin/categories/${h.category.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ description: 'Updated contract description' })
      .expect(200);
    await h.api
      .put('/api/v1/admin/categories/reorder')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ ids: [h.otherCategory.id, h.category.id] })
      .expect(200);
    expect(
      (await h.db.category.findUniqueOrThrow({ where: { id: h.category.id } })).sortOrder,
    ).toBe(1);
    await h.api
      .get(`/api/v1/admin/categories/${h.category.id}/lessons`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .get(`/api/v1/admin/lessons/${h.first.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    await h.api
      .put(`/api/v1/admin/categories/${h.category.id}/lessons/reorder`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ ids: [h.second.id, h.first.id] })
      .expect(200);
    expect((await h.db.lesson.findUniqueOrThrow({ where: { id: h.first.id } })).sortOrder).toBe(1);
    await h.api
      .put(`/api/v1/admin/categories/${h.category.id}/lessons/reorder`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ ids: [h.other.id] })
      .expect(400);
    await h.api
      .patch(`/api/v1/admin/lessons/${h.other.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ categoryId: h.category.id })
      .expect(200);
    expect((await h.db.lesson.findUniqueOrThrow({ where: { id: h.other.id } })).categoryId).toBe(
      h.category.id,
    );
    await h.api
      .delete(`/api/v1/admin/lessons/${h.other.id}`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
  });
  test('published learning category has real object checks and no private storage fields', async () => {
    await h.api
      .put(`/api/v1/admin/users/${h.user.id}/access`)
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ version: 0, accessMode: 'ALL', categoryIds: [], lessonIds: [] })
      .expect(200);
    const category = await h.api
      .get(`/api/v1/learning/categories/${h.category.id}`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    expect(category.body.data.id).toBe(h.category.id);
    const lessons = await h.api
      .get(`/api/v1/learning/categories/${h.category.id}/lessons`)
      .auth(h.userTokens.access, { type: 'bearer' })
      .expect(200);
    expect(lessons.body.meta.total).toBe(2);
    expect(JSON.stringify(lessons.body)).not.toMatch(
      /passwordHash|storageKey|playbackKey|tokenHash/,
    );
  });
  test('dashboard, settings, audit pagination and real readiness use live dependencies', async () => {
    const dashboard = await h.api
      .get('/api/v1/admin/dashboard')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(dashboard.body.data.users).toBe(
      await h.db.user.count({ where: { role: 'USER', deletedAt: null } }),
    );
    const updated = await h.api
      .patch('/api/v1/admin/settings')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ platformName: 'Contract Academy' })
      .expect(200);
    expect(updated.body.data.platformName).toBe('Contract Academy');
    const logs = await h.api
      .get('/api/v1/admin/audit-logs?limit=100')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .expect(200);
    expect(logs.body.data.some((log: { action: string }) => log.action === 'SETTINGS_UPDATE')).toBe(
      true,
    );
    expect(JSON.stringify(logs.body)).not.toContain(h.password);
    await h.api.get('/api/v1/health').expect(200);
    await h.api.get('/api/v1/ready').expect(200);
  });
  test('ADMIN own password requires old secret and revokes every old session', async () => {
    const second = await h.login();
    await h.api
      .patch('/api/v1/auth/change-password')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ oldPassword: 'wrong', newPassword: randomToken() })
      .expect(403);
    const password = randomToken();
    await h.api
      .patch('/api/v1/auth/change-password')
      .auth(h.adminTokens.access, { type: 'bearer' })
      .send({ oldPassword: h.password, newPassword: password })
      .expect(200);
    await h.api.get('/api/v1/auth/me').auth(second.access, { type: 'bearer' }).expect(401);
    await h.login(h.admin.phone, password);
  });
});
