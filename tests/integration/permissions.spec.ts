import { ConflictException } from '@nestjs/common';
import {
  PermissionsService,
  accessibleLessonWhere,
} from '../../src/modules/permissions/permissions.service';
import { Harness, harness } from '../helpers/harness';

describe('PostgreSQL permission transactions', () => {
  let h: Harness;
  let permissions: PermissionsService;
  beforeAll(async () => {
    h = await harness();
    permissions = new PermissionsService(h.db);
  });
  afterAll(async () => {
    await h?.app.close();
  });
  beforeEach(async () => {
    await h.db.userCategoryAccess.deleteMany();
    await h.db.userLessonAccess.deleteMany();
    await h.db.user.update({
      where: { id: h.user.id },
      data: { accessMode: 'SELECTED', accessVersion: 0 },
    });
  });
  const visible = async () =>
    h.db.lesson.findMany({
      where: accessibleLessonWhere(await h.db.user.findUniqueOrThrow({ where: { id: h.user.id } })),
    });
  test('ALL includes existing and future published lessons', async () => {
    await permissions.replace(h.admin.id, h.user.id, {
      version: 0,
      accessMode: 'ALL',
      categoryIds: [],
      lessonIds: [],
    });
    const future = await h.makeLesson();
    expect((await visible()).map((v) => v.id)).toEqual(
      expect.arrayContaining([h.first.id, h.other.id, future.id]),
    );
  });
  test('category grants inherit future lessons and exclude other categories', async () => {
    await permissions.replace(h.admin.id, h.user.id, {
      version: 0,
      accessMode: 'SELECTED',
      categoryIds: [h.category.id],
      lessonIds: [],
    });
    const future = await h.makeLesson();
    const ids = (await visible()).map((v) => v.id);
    expect(ids).toContain(future.id);
    expect(ids).not.toContain(h.other.id);
  });
  test('lesson grant only opens the chosen lesson', async () => {
    await permissions.replace(h.admin.id, h.user.id, {
      version: 0,
      accessMode: 'SELECTED',
      categoryIds: [],
      lessonIds: [h.first.id],
    });
    expect((await visible()).map((v) => v.id)).toEqual([h.first.id]);
  });
  test('ALL to SELECTED clears previous grants', async () => {
    await permissions.replace(h.admin.id, h.user.id, {
      version: 0,
      accessMode: 'ALL',
      categoryIds: [],
      lessonIds: [],
    });
    await permissions.replace(h.admin.id, h.user.id, {
      version: 1,
      accessMode: 'SELECTED',
      categoryIds: [],
      lessonIds: [h.other.id],
    });
    expect((await visible()).map((v) => v.id)).toEqual([h.other.id]);
  });
  test('invalid selection rolls back mode, grants, version and audit', async () => {
    const logs = await h.db.auditLog.count();
    await expect(
      permissions.replace(h.admin.id, h.user.id, {
        version: 0,
        accessMode: 'SELECTED',
        categoryIds: [h.category.id],
        lessonIds: [h.user.id],
      }),
    ).rejects.toThrow();
    expect((await permissions.get(h.user.id)).version).toBe(0);
    expect(await h.db.userCategoryAccess.count()).toBe(0);
    expect(await h.db.auditLog.count()).toBe(logs);
  });
  test('concurrent writers cannot silently overwrite selections', async () => {
    const updates = await Promise.allSettled(
      [h.first.id, h.other.id].map((id) =>
        permissions.replace(h.admin.id, h.user.id, {
          version: 0,
          accessMode: 'SELECTED',
          categoryIds: [],
          lessonIds: [id],
        }),
      ),
    );
    expect(updates.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = updates.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    expect(await h.db.userLessonAccess.count()).toBe(1);
  });
  test('database prevents duplicate grants', async () => {
    const data = { userId: h.user.id, lessonId: h.first.id, grantedBy: h.admin.id };
    await h.db.userLessonAccess.create({ data });
    await expect(h.db.userLessonAccess.create({ data })).rejects.toThrow();
  });
  test('draft and processing videos are invisible', async () => {
    const draft = await h.makeLesson(h.category.id, true, false);
    const processing = await h.makeLesson(h.category.id, false);
    await permissions.replace(h.admin.id, h.user.id, {
      version: 0,
      accessMode: 'ALL',
      categoryIds: [],
      lessonIds: [],
    });
    const ids = (await visible()).map((v) => v.id);
    expect(ids).not.toContain(draft.id);
    expect(ids).not.toContain(processing.id);
  });
});
