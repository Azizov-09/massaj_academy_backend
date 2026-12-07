import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ENV, parseEnvironment } from '../config/env';
import { PrismaService } from './database/prisma.service';
import { StorageService } from './storage/storage.service';
import { QueueService } from './queue/queue.service';

@Global()
@Module({
  imports: [JwtModule.register({ global: true })],
  providers: [
    { provide: ENV, useFactory: () => parseEnvironment(process.env) },
    PrismaService,
    StorageService,
    QueueService,
  ],
  exports: [ENV, PrismaService, StorageService, QueueService, JwtModule],
})
export class InfrastructureModule {}
