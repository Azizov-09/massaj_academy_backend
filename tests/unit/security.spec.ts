import { BadRequestException } from '@nestjs/common';
import { normalizePhone } from '../../src/common/utils/phone';
import {
  equalSecret,
  hashPassword,
  hashToken,
  randomToken,
  verifyPassword,
} from '../../src/common/utils/security';
import { validSignature } from '../../src/workers/video-processing/process';
import { parseEnvironment } from '../../src/config/env';

describe('Security primitives', () => {
  test.each(['901234567', '90 123 45 67', '+998901234567'])(
    'normalizes %s to one identity',
    (phone) => expect(normalizePhone(phone)).toBe('+998901234567'),
  );
  test.each(['', 'invalid', '+998123'])('rejects invalid phone %s', (phone) =>
    expect(() => normalizePhone(phone)).toThrow(BadRequestException),
  );
  test('Argon2id verifies only the correct password with independent salts', async () => {
    const password = randomToken();
    const first = await hashPassword(password);
    const second = await hashPassword(password);
    expect(first).toMatch(/^\$argon2id\$/);
    expect(first).not.toBe(second);
    expect(await verifyPassword(first, password)).toBe(true);
    expect(await verifyPassword(first, 'wrong password')).toBe(false);
  });
  test('refresh tokens have entropy and only their digest is stored', () => {
    const token = randomToken();
    expect(token.length).toBeGreaterThanOrEqual(64);
    expect(randomToken()).not.toBe(token);
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toBe(token);
  });
  test('constant-time equality handles different byte lengths', () => {
    expect(equalSecret('abc', 'abc')).toBe(true);
    expect(equalSecret('a', 'ab')).toBe(false);
    expect(equalSecret('abc', 'abd')).toBe(false);
  });
  test.each(['video/mp4', 'video/webm', 'video/quicktime', 'image/png', 'image/jpeg'])(
    'rejects renamed executable for %s',
    (mime) => expect(validSignature(Buffer.from('MZ executable data'), mime)).toBe(false),
  );
  test('recognizes MP4 signature', () =>
    expect(validSignature(Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]), 'video/mp4')).toBe(true));
  test('recognizes WebM signature', () =>
    expect(validSignature(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm')).toBe(true));
  test('configuration rejects identical signing keys', () => {
    const secret = randomToken();
    expect(() =>
      parseEnvironment({
        DATABASE_URL: 'postgresql://localhost/test',
        REDIS_URL: 'redis://localhost',
        JWT_SECRET: secret,
        PLAYBACK_SECRET: secret,
        CORS_ORIGINS: 'http://localhost:5173',
        PUBLIC_API_URL: 'http://localhost:3000',
        S3_ENDPOINT: 'http://localhost:9000',
        S3_BUCKET: 'test-bucket',
        S3_ACCESS_KEY: 'test',
        S3_SECRET_KEY: randomToken(),
      }),
    ).toThrow('independent');
  });
});
