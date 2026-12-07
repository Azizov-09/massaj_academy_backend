import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  REDIS_PREFIX: z
    .string()
    .regex(/^[a-zA-Z0-9_-]+$/)
    .default('massaj-academy'),
  JWT_SECRET: z.string().min(48),
  PLAYBACK_SECRET: z.string().min(48),
  CORS_ORIGINS: z.string().min(1),
  PUBLIC_API_URL: z.string().url(),
  S3_ENDPOINT: z.string().url(),
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY: z.string().min(3),
  S3_SECRET_KEY: z.string().min(16),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().max(100_000_000_000).default(10_737_418_240),
  STORAGE_QUOTA_BYTES: z.coerce.number().int().positive().default(1_099_511_627_776),
  ACCESS_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  PLAYBACK_TTL_SECONDS: z.coerce.number().int().min(30).max(300).default(120),
  REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  WORKER_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(7_200_000),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(2).default(0),
});

export type Environment = z.infer<typeof schema>;
export function parseEnvironment(source: NodeJS.ProcessEnv): Environment {
  const config = schema.parse(source);
  if (!/^postgres(?:ql)?:\/\//.test(config.DATABASE_URL))
    throw new Error('DATABASE_URL must use PostgreSQL');
  if (!/^rediss?:\/\//.test(config.REDIS_URL)) throw new Error('REDIS_URL must use Redis');
  if (new URL(config.PUBLIC_API_URL).origin !== config.PUBLIC_API_URL)
    throw new Error('PUBLIC_API_URL must be an exact origin without a trailing slash');
  if (config.JWT_SECRET === config.PLAYBACK_SECRET) throw new Error('Use independent JWT secrets');
  const origins = config.CORS_ORIGINS.split(',');
  for (const origin of origins) {
    if (new URL(origin).origin !== origin) throw new Error('CORS requires exact origins');
  }
  if (config.NODE_ENV === 'production') {
    if (!config.S3_PUBLIC_ENDPOINT?.startsWith('https://'))
      throw new Error('Production browser uploads require an HTTPS storage endpoint');
    if (
      !config.PUBLIC_API_URL.startsWith('https://') ||
      origins.some((s) => !s.startsWith('https://'))
    ) {
      throw new Error('Production requires HTTPS origins and public API URL');
    }
  }
  return config;
}
export const ENV = Symbol('ENV');
