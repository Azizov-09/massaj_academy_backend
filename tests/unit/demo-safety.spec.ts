import { resolve } from 'node:path';
import { assertDemoDatabase } from '../../scripts/lib/demo-safety';

const local = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://academy:unused@127.0.0.1:15432/academy',
  PUBLIC_API_URL: 'http://localhost:3000',
  S3_BUCKET: 'academy-private',
};
describe('Demo command isolation', () => {
  test('accepts only the dedicated development cluster', () =>
    expect(() => assertDemoDatabase(local, resolve('tmp/runtime/postgres'))).not.toThrow());
  test.each([
    { NODE_ENV: 'production' },
    { NODE_ENV: 'test' },
    { NODE_ENV: undefined },
    { DATABASE_URL: 'postgresql://academy:unused@production.example:15432/academy' },
    { DATABASE_URL: 'postgresql://academy:unused@localhost:5432/academy' },
    { DATABASE_URL: 'postgresql://academy:unused@localhost:15432/academy_test' },
    { S3_BUCKET: 'production-private' },
    { PUBLIC_API_URL: 'https://academy.example' },
  ])('rejects an unsafe target %o', (override) =>
    expect(() => assertDemoDatabase({ ...local, ...override })).toThrow(),
  );
  test('refuses another cluster even on the development port', () =>
    expect(() => assertDemoDatabase(local, resolve('tmp/other-cluster'))).toThrow());
});
