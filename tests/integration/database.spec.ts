import { randomUUID } from 'node:crypto';
import { harness, Harness } from '../helpers/harness';
import { QueueService } from '../../src/infrastructure/queue/queue.service';

describe('Real PostgreSQL database integrity', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(async () => {
    await h?.app.close();
  });
  test('migration chain is applied and defensive CHECK constraints exist', async () => {
    const rows = await h.db.$queryRaw<
      { count: bigint }[]
    >`SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace`;
    expect(Number(rows[0]?.count)).toBeGreaterThanOrEqual(9);
    const migrations = await h.db.$queryRaw<
      { migration_name: string }[]
    >`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    expect(migrations.map((row) => row.migration_name)).toContain('202612060001_initial');
  });
  test('unique phone constraint rejects a second normalized identity', async () => {
    await expect(
      h.db.user.create({
        data: {
          firstName: 'Duplicate',
          lastName: 'User',
          phone: h.user.phone,
          passwordHash: h.user.passwordHash,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
  test('concurrent first Redis requests share connection readiness', async () => {
    const queue = new QueueService(h.env);
    try {
      expect(
        await Promise.all(
          Array.from({ length: 20 }, async () => (await queue.connectedRedis()).ping()),
        ),
      ).toEqual(Array(20).fill('PONG'));
    } finally {
      await queue.onModuleDestroy();
    }
  });
  test('grant foreign keys reject nonexistent recipients', async () => {
    await expect(
      h.db.userLessonAccess.create({
        data: { userId: randomUUID(), lessonId: h.first.id, grantedBy: h.admin.id },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
  test('category grant composite uniqueness is enforced', async () => {
    const data = { userId: h.user.id, categoryId: h.category.id, grantedBy: h.admin.id };
    await h.db.userCategoryAccess.create({ data });
    await expect(h.db.userCategoryAccess.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });
  test('negative progress is rejected by PostgreSQL independently of DTOs', async () => {
    await expect(
      h.db.lessonProgress.create({
        data: { userId: h.user.id, lessonId: h.first.id, watchedSeconds: -1 },
      }),
    ).rejects.toThrow();
  });
  test('transaction rollback preserves existing rows and removes no unrelated data', async () => {
    const id = randomUUID();
    await expect(
      h.db.$transaction(async (tx) => {
        await tx.category.create({ data: { id, title: 'Rolled back transaction' } });
        throw new Error('rollback probe');
      }),
    ).rejects.toThrow('rollback probe');
    expect(await h.db.category.findUnique({ where: { id } })).toBeNull();
    expect(await h.db.category.findUnique({ where: { id: h.category.id } })).not.toBeNull();
  });
  test('concurrent first settings reads do not race on singleton creation', async () => {
    await h.db.systemSettings.deleteMany();
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.api.get('/api/v1/admin/settings').auth(h.adminTokens.access, { type: 'bearer' }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
    expect(await h.db.systemSettings.count()).toBe(1);
  });
});
