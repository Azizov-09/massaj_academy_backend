import 'reflect-metadata';
import { parseEnvironment } from '../src/config/env';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { normalizePhone } from '../src/common/utils/phone';
import { hashPassword } from '../src/common/utils/security';
import { audit } from '../src/modules/audit/audit.service';

async function main() {
  const env = parseEnvironment(process.env);
  const { ADMIN_PHONE, ADMIN_PASSWORD, ADMIN_FIRST_NAME, ADMIN_LAST_NAME } = process.env;
  if (
    !ADMIN_PHONE ||
    !ADMIN_PASSWORD ||
    ADMIN_PASSWORD.length < 16 ||
    ADMIN_PASSWORD.length > 128 ||
    !ADMIN_FIRST_NAME ||
    !ADMIN_LAST_NAME
  )
    throw new Error(
      'Set ADMIN_PHONE, ADMIN_PASSWORD (16–128 chars), ADMIN_FIRST_NAME and ADMIN_LAST_NAME',
    );
  const db = new PrismaService(env);
  try {
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(7613302)::text AS locked`;
        if (await tx.user.count({ where: { role: 'ADMIN' } }))
          throw new Error('An admin already exists; bootstrap is single-use');
        const user = await tx.user.create({
          data: {
            phone: normalizePhone(ADMIN_PHONE),
            passwordHash: await hashPassword(ADMIN_PASSWORD),
            firstName: ADMIN_FIRST_NAME,
            lastName: ADMIN_LAST_NAME,
            role: 'ADMIN',
            accessMode: 'ALL',
          },
        });
        await audit(tx, user.id, 'ADMIN_BOOTSTRAP', 'User', user.id);
      },
      { timeout: 15000 },
    );
    process.stdout.write('Admin created. Remove bootstrap secrets from the environment.\n');
  } finally {
    await db.$disconnect();
  }
}
void main().catch(() => {
  process.stderr.write(
    'Bootstrap failed. Verify the required environment, database and absence of an existing admin.\n',
  );
  process.exit(1);
});
