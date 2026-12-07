import {
  CreateBucketCommand,
  DeleteBucketPolicyCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';

async function main() {
  const { S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET, S3_ENDPOINT, CORS_ORIGINS } = process.env;
  if (!S3_ACCESS_KEY || !S3_SECRET_KEY || !S3_BUCKET || !S3_ENDPOINT || !CORS_ORIGINS)
    throw new Error('Storage initialization environment is incomplete');
  const client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: S3_ACCESS_KEY, secretAccessKey: S3_SECRET_KEY },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: S3_BUCKET }));
  } catch (error: unknown) {
    if (!(
      error &&
      typeof error === 'object' &&
      '$metadata' in error &&
      (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404
    ))
      throw error;
    await client.send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
  }
  // Dev buckets must have no anonymous access policy.
  await client.send(new DeleteBucketPolicyCommand({ Bucket: S3_BUCKET }));
  // MinIO configures these server-wide; its S3 APIs reject these two operations.
  // Startup must set MINIO_API_CORS_ALLOW_ORIGIN and MINIO_API_STALE_UPLOADS_EXPIRY.
  if (process.argv.includes('--minio')) {
    client.destroy();
    process.stdout.write(
      'Private MinIO bucket initialized; CORS and multipart expiry use server configuration\n',
    );
    return;
  }
  await client.send(
    new PutBucketCorsCommand({
      Bucket: S3_BUCKET,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: CORS_ORIGINS.split(','),
            AllowedMethods: ['PUT'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 300,
          },
        ],
      },
    }),
  );
  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: S3_BUCKET,
      LifecycleConfiguration: {
        Rules: [
          {
            ID: 'abort-incomplete',
            Status: 'Enabled',
            Filter: { Prefix: '' },
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 2 },
          },
        ],
      },
    }),
  );
  client.destroy();
  process.stdout.write('Private development bucket initialized\n');
}
void main().catch((error: unknown) => {
  const code = error instanceof Error ? error.name : 'UnknownError';
  process.stderr.write(`Storage initialization failed (${code})\n`);
  process.exit(1);
});
