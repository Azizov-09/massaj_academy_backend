import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { ENV, Environment } from '../../config/env';

@Injectable()
export class QueueService implements OnModuleDestroy {
  readonly redis: Redis;
  readonly prefix: string;
  private videoQueue?: Queue;
  constructor(@Inject(ENV) private readonly env: Environment) {
    this.prefix = env.REDIS_PREFIX;
    this.redis = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on('error', () => {
      /* Requests fail closed; no credentials are logged. */
    });
  }
  async connectedRedis() {
    if (this.redis.status === 'wait') await this.redis.connect();
    return this.redis;
  }
  async enqueue(id: string, attempt: number) {
    this.videoQueue ??= new Queue('video-processing', {
      prefix: this.prefix,
      connection: { url: this.env.REDIS_URL },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 1000,
      },
    });
    await this.videoQueue.add('process', { assetId: id, attempt }, { jobId: `${id}-${attempt}` });
  }
  async onModuleDestroy() {
    await this.videoQueue?.close();
    this.redis.disconnect();
  }
}
