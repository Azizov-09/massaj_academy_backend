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
// Host test resources share local infrastructure identities, but never the dev database/bucket.
const local = test && existsSync('.env') ? parse(readFileSync('.env')) : {};
const dbPassword = local.POSTGRES_PASSWORD || secret();
const redisPassword = local.REDIS_PASSWORD || secret();
const s3Secret = local.S3_SECRET_KEY || secret();
writeFileSync(
  target,
  [
    `NODE_ENV=${test ? 'test' : 'development'}`,
    'PORT=3000',
    'POSTGRES_USER=academy',
    `POSTGRES_DB=${test ? 'academy_test' : 'academy'}`,
    `POSTGRES_PASSWORD=${dbPassword}`,
    `DATABASE_URL=postgresql://academy:${dbPassword}@localhost:15432/${test ? 'academy_test' : 'academy'}`,
    `REDIS_PASSWORD=${redisPassword}`,
    `REDIS_URL=redis://:${redisPassword}@localhost:16379${test ? '/15' : '/0'}`,
    'REDIS_PREFIX=massaj-academy',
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
    'TRUST_PROXY_HOPS=0',
    'MAX_UPLOAD_BYTES=10737418240',
    'STORAGE_QUOTA_BYTES=1099511627776',
    ...(local.FFMPEG_PATH ? [`FFMPEG_PATH=${local.FFMPEG_PATH}`] : []),
    ...(local.FFPROBE_PATH ? [`FFPROBE_PATH=${local.FFPROBE_PATH}`] : []),
  ].join('\n') + '\n',
  { mode: 0o600 },
);
process.stdout.write(`Created ${target} with random local secrets.\n`);
