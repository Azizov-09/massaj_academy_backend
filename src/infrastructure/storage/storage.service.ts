import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'node:stream';
import { ENV, Environment } from '../../config/env';

@Injectable()
export class StorageService implements OnModuleDestroy {
  readonly client: S3Client;
  private readonly publicClient: S3Client;
  onModuleDestroy() {
    this.client.destroy();
    this.publicClient.destroy();
  }
  constructor(@Inject(ENV) private readonly env: Environment) {
    const options = {
      region: env.S3_REGION,
      forcePathStyle: true,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 600000 },
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    };
    this.client = new S3Client({ ...options, endpoint: env.S3_ENDPOINT });
    this.publicClient = new S3Client({
      ...options,
      endpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
    });
  }
  health() {
    return this.client.send(new HeadBucketCommand({ Bucket: this.env.S3_BUCKET }));
  }
  async createMultipart(key: string, contentType: string) {
    const result = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.env.S3_BUCKET,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!result.UploadId) throw new Error('Storage did not return upload ID');
    return result.UploadId;
  }
  async partUrl(key: string, uploadId: string, partNumber: number, size: number) {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.env.S3_BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: size,
      }),
      { expiresIn: 300 },
    );
  }
  async parts(key: string, uploadId: string) {
    const parts: { partNumber: number; etag: string; size: number }[] = [];
    let marker: string | undefined;
    do {
      const result = await this.client.send(
        new ListPartsCommand({
          Bucket: this.env.S3_BUCKET,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      for (const part of result.Parts ?? []) {
        if (part.PartNumber && part.ETag)
          parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: part.Size ?? 0 });
      }
      marker = result.IsTruncated ? result.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }
  complete(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
    return this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.env.S3_BUCKET,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
      }),
    );
  }
  abort(key: string, uploadId: string) {
    return this.client.send(
      new AbortMultipartUploadCommand({ Bucket: this.env.S3_BUCKET, Key: key, UploadId: uploadId }),
    );
  }
  head(key: string) {
    return this.client.send(new HeadObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
  }
  get(key: string) {
    return this.client.send(new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
  }
  put(key: string, body: Readable | Buffer, contentType: string, contentLength?: number) {
    return this.client.send(
      new PutObjectCommand({
        Bucket: this.env.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: contentLength,
      }),
    );
  }
  async removePrefix(prefix: string) {
    let continuation: string | undefined;
    do {
      const result = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.env.S3_BUCKET,
          Prefix: prefix,
          ContinuationToken: continuation,
        }),
      );
      const objects = result.Contents?.map(({ Key }) => ({ Key }));
      if (objects?.length) {
        const deleted = await this.client.send(
          new DeleteObjectsCommand({ Bucket: this.env.S3_BUCKET, Delete: { Objects: objects } }),
        );
        if (deleted.Errors?.length) throw new Error('Object cleanup failed');
      }
      continuation = result.NextContinuationToken;
    } while (continuation);
  }
  async removeStaleOutputs(assetId: string, cutoff: Date, keepPrefix?: string) {
    let continuation: string | undefined;
    do {
      const result = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.env.S3_BUCKET,
          Prefix: `media/${assetId}/outputs/`,
          ContinuationToken: continuation,
        }),
      );
      const objects = result.Contents?.filter(
        (item) =>
          item.Key &&
          item.LastModified &&
          item.LastModified < cutoff &&
          !item.Key.startsWith(keepPrefix ?? '\0'),
      ).map(({ Key }) => ({ Key }));
      if (objects?.length) {
        const deleted = await this.client.send(
          new DeleteObjectsCommand({ Bucket: this.env.S3_BUCKET, Delete: { Objects: objects } }),
        );
        if (deleted.Errors?.length) throw new Error('Stale output cleanup failed');
      }
      continuation = result.NextContinuationToken;
    } while (continuation);
  }
}
