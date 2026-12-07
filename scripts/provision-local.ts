import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { Client } from 'pg';

async function main() {
  const local = parse(await readFile('.env'));
  if (!local.DATABASE_URL) throw new Error('Generate the local .env first');
  const url = new URL(local.DATABASE_URL);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '15432' ||
    url.pathname !== '/academy'
  )
    throw new Error('Provisioning is restricted to the dedicated local Academy cluster');
  url.pathname = '/postgres';
  const db = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000 });
  try {
    await db.connect();
    const result = await db.query<{ data_directory: string }>('SHOW data_directory');
    const actual = result.rows[0]?.data_directory.replaceAll('\\', '/').toLowerCase();
    const expected = resolve('tmp/runtime/postgres').replaceAll('\\', '/').toLowerCase();
    if (actual !== expected)
      throw new Error('Refusing to provision a cluster outside backend/tmp/runtime/postgres');
    for (const name of ['academy', 'academy_test']) {
      if (!(await db.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount) {
        await db.query(
          name === 'academy' ? 'CREATE DATABASE academy' : 'CREATE DATABASE academy_test',
        );
      }
    }
    process.stdout.write(
      'Verified the dedicated cluster; academy and academy_test databases exist. No data was removed.\n',
    );
  } finally {
    await db.end();
  }
}
void main().catch(() => {
  process.stderr.write('Local database provisioning failed; verify dedicated cluster and logs.\n');
  process.exit(1);
});
