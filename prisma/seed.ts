import 'reflect-metadata';
import 'dotenv/config';
import { AdminSeedEnvironment, parseAdminSeedEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { hashPassword } from '../src/common/utils/security';
import { audit } from '../src/modules/audit/audit.service';

export interface SeedAdminResult {
  status: 'created' | 'unchanged';
  userId: string;
}

export async function seedAdmin(
  db: PrismaService,
  adminEnv: AdminSeedEnvironment,
): Promise<SeedAdminResult> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7613302)::text AS locked`;

      const byPhone = await tx.user.findUnique({ where: { phone: adminEnv.phone } });
      if (byPhone) {
        if (byPhone.role !== 'ADMIN') {
          throw new Error('Refusing to convert an existing USER account into ADMIN');
        }
        if (byPhone.deletedAt) {
          throw new Error('Target admin phone belongs to an archived account');
        }
        return { status: 'unchanged', userId: byPhone.id };
      }

      const existingAdmin = await tx.user.findFirst({
        where: { role: 'ADMIN', deletedAt: null },
        select: { id: true },
      });
      if (existingAdmin) {
        throw new Error(
          'An active ADMIN account already exists; refusing duplicate admin creation',
        );
      }

      const passwordHash = await hashPassword(adminEnv.password);
      const user = await tx.user.create({
        data: {
          phone: adminEnv.phone,
          passwordHash,
          firstName: adminEnv.firstName,
          lastName: adminEnv.lastName,
          role: 'ADMIN',
          status: 'ACTIVE',
          accessMode: 'ALL',
        },
        select: { id: true },
      });

      await audit(tx, user.id, 'ADMIN_SEED', 'User', user.id);
      return { status: 'created', userId: user.id };
    },
    { timeout: 15000 },
  );
}

async function main() {
  const adminEnv = parseAdminSeedEnvironment(process.env);
  const db = new PrismaService(adminEnv.env);
  try {
    const result = await seedAdmin(db, adminEnv);
    process.stdout.write(
      result.status === 'created'
        ? 'Admin created cleanly.\n'
        : 'Admin already exists; idempotent check passed without resetting password.\n',
    );
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Admin seed failed; verify configuration and DB';
    process.stderr.write(`Admin seed failed: ${message}\n`);
    process.exit(1);
  });
}
