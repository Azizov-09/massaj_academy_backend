import { resolve } from 'node:path';

export function assertDemoDatabase(source: NodeJS.ProcessEnv, dataDirectory?: string) {
  const url = new URL(source.DATABASE_URL ?? 'file:///invalid');
  if (
    source.NODE_ENV !== 'development' ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '15432' ||
    url.pathname !== '/academy' ||
    source.PUBLIC_API_URL !== 'http://localhost:3000' ||
    source.S3_BUCKET !== 'academy-private'
  )
    throw new Error('Demo commands require the dedicated local Academy development environment');
  if (
    dataDirectory !== undefined &&
    resolve(dataDirectory).toLowerCase() !== resolve('tmp/runtime/postgres').toLowerCase()
  ) {
    throw new Error('Demo commands refuse an unrelated PostgreSQL cluster');
  }
}
