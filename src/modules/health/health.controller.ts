import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { QueueService } from '../../infrastructure/queue/queue.service';

@Public()
@ApiTags('Infrastructure')
@Controller()
export class HealthController {
  constructor(
    private readonly db: PrismaService,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
  ) {}
  @Get('health') health() {
    return { status: 'ok' };
  }
  @Get('ready') async ready() {
    try {
      await Promise.all([
        this.db.$queryRaw`SELECT 1`,
        this.queue.connectedRedis().then((r) => r.ping()),
        this.storage.health(),
      ]);
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException('Dependencies are not ready');
    }
  }
}
