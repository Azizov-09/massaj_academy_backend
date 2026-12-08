import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { Environment, parseAdminSeedEnvironment, parseEnvironment } from '../../src/config/env';
import { hashPassword, randomToken, verifyPassword } from '../../src/common/utils/security';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { QueueService } from '../../src/infrastructure/queue/queue.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { UsersService } from '../../src/modules/users/users.service';
import { Principal } from '../../src/common/decorators/auth';
import { seedAdmin } from '../../prisma/seed';
import { resetAdminPassword } from '../../scripts/reset-admin-password';

interface StoredUser {
  id: string;
  phone: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'USER';
  status: 'ACTIVE' | 'BLOCKED' | 'ARCHIVED';
  accessMode: 'ALL' | 'CUSTOM';
  deletedAt: Date | null;
}

interface StoredSession {
  id: string;
  userId: string;
  revokedAt: Date | null;
}

function baseEnv(overrides: Partial<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://academy:test@127.0.0.1:15432/academy_test',
    REDIS_URL: 'redis://127.0.0.1:16379/15',
    JWT_SECRET: randomToken(),
    PLAYBACK_SECRET: randomToken(),
    CORS_ORIGINS: 'http://localhost:5173',
    PUBLIC_API_URL: 'http://localhost:3000',
    S3_ENDPOINT: 'http://127.0.0.1:19000',
    S3_BUCKET: 'academy-test-private',
    S3_ACCESS_KEY: 'minio-test',
    S3_SECRET_KEY: randomToken(),
    ...overrides,
  };
}

function strongAdminInput(): string {
  return `Aa9!${randomToken().slice(0, 20)}`;
}

function createFakeDb(initialUsers: StoredUser[] = [], initialSessions: StoredSession[] = []) {
  const users = [...initialUsers];
  const sessions = [...initialSessions];
  const audits: Array<{
    actorId: string | null;
    action: string;
    entityType: string;
    entityId: string;
  }> = [];

  const tx = {
    $queryRaw: async () => [{ locked: '1' }],
    user: {
      findUnique: async ({ where }: { where: { id?: string; phone?: string } }) =>
        users.find((u) => (where.id ? u.id === where.id : u.phone === where.phone)) ?? null,
      findFirst: async ({
        where,
      }: {
        where: { id?: string; role?: string; deletedAt?: Date | null };
      }) =>
        users.find(
          (u) =>
            (where.id === undefined || u.id === where.id) &&
            (where.role === undefined || u.role === where.role) &&
            (where.deletedAt === undefined || u.deletedAt === where.deletedAt),
        ) ?? null,
      create: async ({ data }: { data: Omit<StoredUser, 'id' | 'deletedAt'> }) => {
        const created: StoredUser = { ...data, id: randomUUID(), deletedAt: null };
        users.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<StoredUser> }) => {
        const index = users.findIndex((u) => u.id === where.id);
        const current = users[index];
        if (!current) throw new Error('User not found');
        const updated: StoredUser = {
          id: current.id,
          phone: data.phone ?? current.phone,
          passwordHash: data.passwordHash ?? current.passwordHash,
          firstName: data.firstName ?? current.firstName,
          lastName: data.lastName ?? current.lastName,
          role: data.role ?? current.role,
          status: data.status ?? current.status,
          accessMode: data.accessMode ?? current.accessMode,
          deletedAt: data.deletedAt === undefined ? current.deletedAt : data.deletedAt,
        };
        users[index] = updated;
        return updated;
      },
    },
    refreshSession: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { userId: string; revokedAt: null };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const session of sessions) {
          if (session.userId === where.userId && session.revokedAt === null) {
            session.revokedAt = data.revokedAt;
            count += 1;
          }
        }
        return { count };
      },
    },
    auditLog: {
      create: async ({
        data,
      }: {
        data: { actorId: string | null; action: string; entityType: string; entityId: string };
      }) => {
        audits.push(data);
        return data;
      },
    },
  };

  const db = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaService;

  return { db, users, sessions, audits };
}

describe('Admin seeder and security hardening', () => {
  test('parseAdminSeedEnvironment normalizes Uzbek phone numbers and validates strong password', () => {
    const input = strongAdminInput();
    const parsed = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '901000001',
        ADMIN_PASSWORD: input,
      }),
    );
    expect(parsed.phone).toBe('+998901000001');
    expect(parsed.password).toBe(input);
  });

  test('parseAdminSeedEnvironment rejects missing, short, weak, or non-diverse passwords', () => {
    expect(() =>
      parseAdminSeedEnvironment(
        baseEnv({
          ADMIN_FIRST_NAME: 'Admin',
          ADMIN_LAST_NAME: 'Administrator',
          ADMIN_PHONE: '+998901000001',
        }),
      ),
    ).toThrow();

    for (const candidate of [
      'Short1!a',
      'alllowercasecharacters1234',
      'ALLUPPERCASECHARACTERS1234',
      'NoDigitsAnywhereHereStrong!',
      'AdminPasswordMarker123456!',
      'Aa1Aa1Aa1Aa1Aa1Aa1Aa1Aa1',
    ]) {
      expect(() =>
        parseAdminSeedEnvironment(
          baseEnv({
            ADMIN_FIRST_NAME: 'Admin',
            ADMIN_LAST_NAME: 'Administrator',
            ADMIN_PHONE: '+998901000001',
            ADMIN_PASSWORD: candidate,
          }),
        ),
      ).toThrow();
    }
  });

  test('parseEnvironment rejects low-entropy secrets in production', () => {
    expect(() =>
      parseEnvironment(
        baseEnv({
          NODE_ENV: 'production',
          PUBLIC_API_URL: 'https://api.academy.test',
          CORS_ORIGINS: 'https://academy.test',
          S3_PUBLIC_ENDPOINT: 'https://cdn.academy.test',
          JWT_SECRET: 'a'.repeat(48),
          PLAYBACK_SECRET: randomToken(),
          S3_SECRET_KEY: randomToken(),
        }),
      ),
    ).toThrow('placeholders or low-entropy');
  });

  test('seedAdmin creates ADMIN/ACTIVE account with Argon2id hash and is idempotent on repeat', async () => {
    const adminEnv = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '+998901000001',
        ADMIN_PASSWORD: strongAdminInput(),
      }),
    );
    const { db, users, audits } = createFakeDb();

    const first = await seedAdmin(db, adminEnv);
    expect(first.status).toBe('created');
    expect(users).toHaveLength(1);
    const created = users[0]!;
    expect(created).toMatchObject({
      phone: '+998901000001',
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    expect(created.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(created.passwordHash, adminEnv.password)).toBe(true);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('ADMIN_SEED');

    const originalHash = created.passwordHash;
    const rotatedEnv = { ...adminEnv, password: strongAdminInput() };
    const second = await seedAdmin(db, rotatedEnv);
    expect(second.status).toBe('unchanged');
    expect(users[0]?.passwordHash).toBe(originalHash);
    expect(audits).toHaveLength(1);
  });

  test('seedAdmin refuses converting an existing USER into ADMIN', async () => {
    const { db, users } = createFakeDb([
      {
        id: randomUUID(),
        phone: '+998901000001',
        passwordHash: await hashPassword(strongAdminInput()),
        firstName: 'Regular',
        lastName: 'Learner',
        role: 'USER',
        status: 'ACTIVE',
        accessMode: 'CUSTOM',
        deletedAt: null,
      },
    ]);
    const adminEnv = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '+998901000001',
        ADMIN_PASSWORD: strongAdminInput(),
      }),
    );

    await expect(seedAdmin(db, adminEnv)).rejects.toThrow('USER');
    expect(users[0]?.role).toBe('USER');
  });

  test('seedAdmin refuses creating a second ADMIN when another ADMIN already exists', async () => {
    const { db, users } = createFakeDb([
      {
        id: randomUUID(),
        phone: '+998901000099',
        passwordHash: await hashPassword(strongAdminInput()),
        firstName: 'Existing',
        lastName: 'Admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        accessMode: 'ALL',
        deletedAt: null,
      },
    ]);
    const adminEnv = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '+998901000001',
        ADMIN_PASSWORD: strongAdminInput(),
      }),
    );

    await expect(seedAdmin(db, adminEnv)).rejects.toThrow('already exists');
    expect(users).toHaveLength(1);
  });

  test('seedAdmin rejects seeding when target phone belongs to an archived account', async () => {
    const { db } = createFakeDb([
      {
        id: randomUUID(),
        phone: '+998901000001',
        passwordHash: await hashPassword(strongAdminInput()),
        firstName: 'Archived',
        lastName: 'Admin',
        role: 'ADMIN',
        status: 'ARCHIVED',
        accessMode: 'ALL',
        deletedAt: new Date(),
      },
    ]);
    const adminEnv = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '+998901000001',
        ADMIN_PASSWORD: strongAdminInput(),
      }),
    );

    await expect(seedAdmin(db, adminEnv)).rejects.toThrow('archived');
  });

  test('resetAdminPassword rotates hash, revokes sessions, audits, and rejects non-admin accounts', async () => {
    const adminId = randomUUID();
    const oldPassword = strongAdminInput();
    const newPassword = strongAdminInput();
    const { db, users, sessions, audits } = createFakeDb(
      [
        {
          id: adminId,
          phone: '+998901000001',
          passwordHash: await hashPassword(oldPassword),
          firstName: 'Old',
          lastName: 'Name',
          role: 'ADMIN',
          status: 'ACTIVE',
          accessMode: 'ALL',
          deletedAt: null,
        },
        {
          id: randomUUID(),
          phone: '+998901000002',
          passwordHash: await hashPassword(oldPassword),
          firstName: 'Regular',
          lastName: 'User',
          role: 'USER',
          status: 'ACTIVE',
          accessMode: 'CUSTOM',
          deletedAt: null,
        },
      ],
      [{ id: randomUUID(), userId: adminId, revokedAt: null }],
    );

    const adminEnv = parseAdminSeedEnvironment(
      baseEnv({
        ADMIN_FIRST_NAME: 'Admin',
        ADMIN_LAST_NAME: 'Administrator',
        ADMIN_PHONE: '+998901000001',
        ADMIN_PASSWORD: newPassword,
      }),
    );

    await resetAdminPassword(db, adminEnv);
    const updatedAdmin = users[0]!;
    const adminSession = sessions[0]!;
    expect(await verifyPassword(updatedAdmin.passwordHash, newPassword)).toBe(true);
    expect(await verifyPassword(updatedAdmin.passwordHash, oldPassword)).toBe(false);
    expect(updatedAdmin.firstName).toBe('Admin');
    expect(updatedAdmin.lastName).toBe('Administrator');
    expect(adminSession.revokedAt).toBeInstanceOf(Date);
    expect(audits.at(-1)?.action).toBe('ADMIN_PASSWORD_RESET');

    await expect(resetAdminPassword(db, { ...adminEnv, phone: '+998901000002' })).rejects.toThrow(
      'Active ADMIN account',
    );
  });

  test('AuthService.changePassword rejects identical old and new passwords', async () => {
    const currentPassword = strongAdminInput();
    const passwordHash = await hashPassword(currentPassword);
    const { db } = createFakeDb();
    const authService = new AuthService(
      db,
      {} as JwtService,
      {} as QueueService,
      parseEnvironment(baseEnv()) as Environment,
    );
    const principal = {
      sessionId: randomUUID(),
      user: {
        id: randomUUID(),
        role: 'ADMIN' as const,
        status: 'ACTIVE' as const,
        passwordHash,
      },
    } as unknown as Principal;

    await expect(
      authService.changePassword(principal, {
        oldPassword: currentPassword,
        newPassword: currentPassword,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  test('UsersService.status sets deletedAt and revokes sessions when transitioning to ARCHIVED', async () => {
    const userId = randomUUID();
    const actorId = randomUUID();
    const { db, users, sessions, audits } = createFakeDb(
      [
        {
          id: userId,
          phone: '+998901000010',
          passwordHash: await hashPassword(strongAdminInput()),
          firstName: 'Test',
          lastName: 'Learner',
          role: 'USER',
          status: 'ACTIVE',
          accessMode: 'CUSTOM',
          deletedAt: null,
        },
      ],
      [{ id: randomUUID(), userId, revokedAt: null }],
    );
    const usersService = new UsersService(db);

    await usersService.status(actorId, userId, 'ARCHIVED');
    const updatedUser = users[0]!;
    const revokedSession = sessions[0]!;
    expect(updatedUser.status).toBe('ARCHIVED');
    expect(updatedUser.deletedAt).toBeInstanceOf(Date);
    expect(revokedSession.revokedAt).toBeInstanceOf(Date);
    expect(audits.at(-1)?.action).toBe('USER_STATUS');
  });
});
