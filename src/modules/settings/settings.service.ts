import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { audit } from '../audit/audit.service';

@Injectable()
export class SettingsService {
  constructor(private readonly db: PrismaService) {}
  get() {
    return this.db.systemSettings.upsert({
      where: { id: 'system' },
      create: { id: 'system' },
      update: {},
    });
  }
  update(actorId: string, platformName: string) {
    return this.db.$transaction(async (tx) => {
      const settings = await tx.systemSettings.upsert({
        where: { id: 'system' },
        create: { id: 'system', platformName },
        update: { platformName },
      });
      await audit(tx, actorId, 'SETTINGS_UPDATE', 'SystemSettings', 'system', { platformName });
      return settings;
    });
  }
}
