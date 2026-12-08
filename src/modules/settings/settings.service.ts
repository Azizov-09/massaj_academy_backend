import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { audit } from '../audit/audit.service';

@Injectable()
export class SettingsService {
  constructor(private readonly db: PrismaService) {}
  async get() {
    await this.db.systemSettings.createMany({ data: [{ id: 'system' }], skipDuplicates: true });
    return this.db.systemSettings.findUniqueOrThrow({ where: { id: 'system' } });
  }
  update(actorId: string, platformName: string) {
    return this.db.$transaction(async (tx) => {
      await tx.systemSettings.createMany({
        data: [{ id: 'system', platformName }],
        skipDuplicates: true,
      });
      const settings = await tx.systemSettings.update({
        where: { id: 'system' },
        data: { platformName },
      });
      await audit(tx, actorId, 'SETTINGS_UPDATE', 'SystemSettings', 'system', { platformName });
      return settings;
    });
  }
}
