import 'dotenv/config';
import { z } from 'zod';
import { normalizePhone } from '../common/utils/phone';

const optionalTrimmed = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

const optionalPassword = z.preprocess(
  (value) => (typeof value === 'string' && value === '' ? undefined : value),
  z.string().min(16).max(128).optional(),
);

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
  S3_REGION: z.string().min(1).default('us-east-1'),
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
  FFMPEG_PATH: z.string().min(1).default('ffmpeg'),
  FFPROBE_PATH: z.string().min(1).default('ffprobe'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(2).default(0),
  ADMIN_FIRST_NAME: optionalTrimmed,
  ADMIN_LAST_NAME: optionalTrimmed,
  ADMIN_PHONE: optionalTrimmed,
  ADMIN_PASSWORD: optionalPassword,
});

const WEAK_SECRET_MARKERS = ['replace', 'changeme', 'default', 'example', 'secret123', 'password'];

function isLowEntropyOrPlaceholder(value: string, minUniqueChars = 10): boolean {
  const lower = value.toLowerCase();
  if (WEAK_SECRET_MARKERS.some((marker) => lower.includes(marker))) return true;
  return new Set(value).size < minUniqueChars;
}

export type Environment = z.infer<typeof schema>;

export interface AdminSeedEnvironment {
  env: Environment;
  firstName: string;
  lastName: string;
  phone: string;
  password: string;
}

export function parseEnvironment(source: NodeJS.ProcessEnv): Environment {
  const config = schema.parse(source);
  if (!/^postgres(?:ql)?:\/\//.test(config.DATABASE_URL))
    throw new Error('DATABASE_URL must use PostgreSQL');
  if (!/^rediss?:\/\//.test(config.REDIS_URL)) throw new Error('REDIS_URL must use Redis');
  if (new URL(config.PUBLIC_API_URL).origin !== config.PUBLIC_API_URL)
    throw new Error('PUBLIC_API_URL must be an exact origin without a trailing slash');
  if (config.JWT_SECRET === config.PLAYBACK_SECRET) throw new Error('Use independent JWT secrets');
  const origins = config.CORS_ORIGINS.split(',').map((origin) => origin.trim());
  for (const origin of origins) {
    if (!origin || new URL(origin).origin !== origin)
      throw new Error('CORS requires exact origins');
  }
  if (config.ADMIN_PHONE) {
    normalizePhone(config.ADMIN_PHONE);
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
    if (
      isLowEntropyOrPlaceholder(config.JWT_SECRET, 16) ||
      isLowEntropyOrPlaceholder(config.PLAYBACK_SECRET, 16) ||
      isLowEntropyOrPlaceholder(config.S3_SECRET_KEY, 10)
    ) {
      throw new Error('Production secrets must not use placeholders or low-entropy values');
    }
  }
  return config;
}

export function parseAdminSeedEnvironment(source: NodeJS.ProcessEnv): AdminSeedEnvironment {
  const env = parseEnvironment(source);
  const adminSchema = z.object({
    ADMIN_FIRST_NAME: z.string().trim().min(1).max(100),
    ADMIN_LAST_NAME: z.string().trim().min(1).max(100),
    ADMIN_PHONE: z.string().trim().min(9).max(30),
    ADMIN_PASSWORD: z
      .string()
      .min(16, 'ADMIN_PASSWORD must be 16–128 characters')
      .max(128, 'ADMIN_PASSWORD must be 16–128 characters')
      .refine((pwd) => /[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /[0-9]/.test(pwd), {
        message: 'ADMIN_PASSWORD must contain uppercase, lowercase and numeric characters',
      })
      .refine((pwd) => !isLowEntropyOrPlaceholder(pwd, 8), {
        message: 'ADMIN_PASSWORD must be a strong non-placeholder secret',
      }),
  });
  const parsed = adminSchema.parse(source);
  return {
    env,
    firstName: parsed.ADMIN_FIRST_NAME,
    lastName: parsed.ADMIN_LAST_NAME,
    phone: normalizePhone(parsed.ADMIN_PHONE),
    password: parsed.ADMIN_PASSWORD,
  };
}

export const ENV = Symbol('ENV');
