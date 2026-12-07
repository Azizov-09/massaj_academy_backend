import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PageQuery, pageArgs, pageResult } from '../../common/http.dto';

// Callers pass only explicitly selected non-secret fields, never request bodies.
export function audit(
  tx: Prisma.TransactionClient,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Prisma.InputJsonObject = {},
) {
  return tx.auditLog.create({
    data: { actorId, action, entityType, entityId, sanitizedMetadata: metadata },
  });
}
@Injectable()
export class AuditService {
  constructor(private readonly db: PrismaService) {}
  async list(query: PageQuery) {
    const [rows, total] = await this.db.$transaction([
      this.db.auditLog.findMany({
        ...pageArgs(query),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.db.auditLog.count(),
    ]);
    return pageResult(rows, total, query);
  }
}
