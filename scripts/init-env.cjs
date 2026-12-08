const { randomBytes } = require('node:crypto');
const { writeFileSync, existsSync, readFileSync } = require('node:fs');
const { parse } = require('dotenv');

const test = process.argv.includes('--test');
const target = test ? '.env.test' : '.env';
if (existsSync(target)) {
  process.stderr.write(`${target} already exists; refusing to replace secrets\n`);
  process.exit(1);
}

const secret = () => randomBytes(32).toString('hex');
const strongAdminPassword = () => `Adm!${randomBytes(18).toString('base64url')}9Az`;

// Host test resources share local infrastructure identities, but never the dev database/bucket.
const local = test && existsSync('.env') ? parse(readFileSync('.env')) : {};
const dbPassword = local.POSTGRES_PASSWORD || secret();
const redisPassword = local.REDIS_PASSWORD || secret();
const s3Secret = local.S3_SECRET_KEY || secret();

const lines = [
  `NODE_ENV=${test ? 'test' : 'development'}`,
  'PORT=3000',
  'POSTGRES_USER=academy',
  `POSTGRES_DB=${test ? 'academy_test' : 'academy'}`,
  `POSTGRES_PASSWORD=${dbPassword}`,
  `DATABASE_URL=postgresql://academy:${dbPassword}@localhost:15432/${test ? 'academy_test' : 'academy'}`,
  `REDIS_PASSWORD=${redisPassword}`,
  `REDIS_URL=redis://:${redisPassword}@localhost:16379${test ? '/15' : '/0'}`,
  `REDIS_PREFIX=${test ? 'massaj-academy-test' : 'massaj-academy'}`,
  `JWT_SECRET=${secret()}`,
  `PLAYBACK_SECRET=${secret()}`,
  'CORS_ORIGINS=http://localhost:5173',
  'PUBLIC_API_URL=http://localhost:3000',
  'S3_ENDPOINT=http://localhost:19000',
  'S3_PUBLIC_ENDPOINT=http://localhost:19000',
  'S3_REGION=us-east-1',
  `S3_BUCKET=${test ? 'academy-test-private' : 'academy-private'}`,
  `S3_ACCESS_KEY=${local.S3_ACCESS_KEY || 'academy-local'}`,
  `S3_SECRET_KEY=${s3Secret}`,
  'MAX_UPLOAD_BYTES=10737418240',
  'STORAGE_QUOTA_BYTES=1099511627776',
  'ACCESS_TTL_SECONDS=300',
  'PLAYBACK_TTL_SECONDS=120',
  'REFRESH_TTL_DAYS=14',
  'WORKER_CONCURRENCY=1',
  'WORKER_TIMEOUT_MS=7200000',
  'TRUST_PROXY_HOPS=0',
  `FFMPEG_PATH=${local.FFMPEG_PATH || 'ffmpeg'}`,
  `FFPROBE_PATH=${local.FFPROBE_PATH || 'ffprobe'}`,
  ...(test
    ? []
    : [
        'ADMIN_FIRST_NAME=Admin',
        'ADMIN_LAST_NAME=Administrator',
        'ADMIN_PHONE=+998901000001',
        `ADMIN_PASSWORD=${strongAdminPassword()}`,
      ]),
];

writeFileSync(target, lines.join('\n') + '\n', { mode: 0o600 });
process.stdout.write(`Created ${target} with random local secrets.\n`);
