import 'reflect-metadata';
import 'dotenv/config';
import { AdminSeedEnvironment, parseAdminSeedEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { hashPassword } from '../src/common/utils/security';
import { audit } from '../src/modules/audit/audit.service';

export async function resetAdminPassword(
  db: PrismaService,
  adminEnv: AdminSeedEnvironment,
): Promise<{ userId: string }> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7613303)::text AS locked`;

      const admin = await tx.user.findUnique({ where: { phone: adminEnv.phone } });
      if (!admin || admin.role !== 'ADMIN' || admin.deletedAt) {
        throw new Error('Active ADMIN account for ADMIN_PHONE was not found');
      }

      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${admin.id}::uuid FOR UPDATE`;

      const passwordHash = await hashPassword(adminEnv.password);
      await tx.user.update({
        where: { id: admin.id },
        data: {
          passwordHash,
          firstName: adminEnv.firstName,
          lastName: adminEnv.lastName,
          status: 'ACTIVE',
        },
      });

      await tx.refreshSession.updateMany({
        where: { userId: admin.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await audit(tx, admin.id, 'ADMIN_PASSWORD_RESET', 'User', admin.id);
      return { userId: admin.id };
    },
    { timeout: 15000 },
  );
}

async function main() {
  const adminEnv = parseAdminSeedEnvironment(process.env);
  const db = new PrismaService(adminEnv.env);
  try {
    await resetAdminPassword(db, adminEnv);
    process.stdout.write('Admin password updated and all existing sessions revoked.\n');
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Admin password reset failed';
    process.stderr.write(`Admin password reset failed: ${message}\n`);
    process.exit(1);
  });
}
