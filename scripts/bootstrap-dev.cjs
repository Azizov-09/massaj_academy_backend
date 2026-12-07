const { readFileSync, writeFileSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parse } = require('dotenv');
const env = parse(readFileSync('.env'));
if (
  env.NODE_ENV !== 'development' ||
  new URL(env.DATABASE_URL).pathname !== '/academy' ||
  new URL(env.DATABASE_URL).port !== '15432'
)
  throw new Error('Development bootstrap requires the dedicated local Academy database');
const destination = resolve('tmp/runtime/admin-credentials.json');
if (existsSync(destination)) {
  process.stdout.write('Development credentials already exist; refusing to reset an account.\n');
  process.exit(0);
}
const credentials = { phone: '+998901000001', password: randomBytes(32).toString('base64url') };
const result = spawnSync(process.execPath, ['dist/prisma/seed.js'], {
  windowsHide: true,
  stdio: 'inherit',
  env: {
    ...process.env,
    ...env,
    ADMIN_PHONE: credentials.phone,
    ADMIN_PASSWORD: credentials.password,
    ADMIN_FIRST_NAME: 'Academy',
    ADMIN_LAST_NAME: 'Administrator',
  },
});
if (result.status !== 0) process.exit(result.status ?? 1);
writeFileSync(destination, JSON.stringify(credentials, null, 2), { mode: 0o600, flag: 'wx' });
process.stdout.write(
  'Development credentials saved only in ignored tmp/runtime/admin-credentials.json.\n',
);
