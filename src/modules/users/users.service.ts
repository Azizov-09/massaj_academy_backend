import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { pageArgs, pageResult } from '../../common/http.dto';
import { normalizePhone } from '../../common/utils/phone';
import { hashPassword } from '../../common/utils/security';
import { audit } from '../audit/audit.service';
import { userSelect } from './user.select';
import { CreateUserDto, UpdateUserDto, UserQuery } from './users.dto';
import { Prisma, UserStatus } from '../../generated/prisma/client';

@Injectable()
export class UsersService {
  constructor(private readonly db: PrismaService) {}
  async list(query: UserQuery) {
    const where: Prisma.UserWhereInput = {
      role: 'USER',
      deletedAt: null,
      status: query.status,
      accessMode: query.accessMode,
      ...(query.search
        ? {
            OR: ['firstName', 'lastName', 'phone'].map((key) => ({
              [key]: { contains: query.search, mode: 'insensitive' },
            })),
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.user.findMany({
        where,
        select: userSelect,
        ...pageArgs(query),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.db.user.count({ where }),
    ]);
    return pageResult(rows, total, query);
  }
  async get(id: string) {
    const user = await this.db.user.findFirst({
      where: { id, role: 'USER', deletedAt: null },
      select: userSelect,
    });
    if (!user) throw new NotFoundException();
    return user;
  }
  async create(actorId: string, dto: CreateUserDto) {
    const passwordHash = await hashPassword(dto.password);
    return this.db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: normalizePhone(dto.phone),
          passwordHash,
          role: 'USER',
        },
        select: userSelect,
      });
      await audit(tx, actorId, 'USER_CREATE', 'User', user.id);
      return user;
    });
  }
  async update(actorId: string, id: string, dto: UpdateUserDto) {
    return this.mutate(actorId, id, 'USER_UPDATE', {
      firstName: dto.firstName,
      lastName: dto.lastName,
      phone: dto.phone ? normalizePhone(dto.phone) : undefined,
    });
  }
  async status(actorId: string, id: string, status: UserStatus) {
    return this.mutate(
      actorId,
      id,
      'USER_STATUS',
      { status, deletedAt: status === 'ARCHIVED' ? new Date() : null },
      status !== 'ACTIVE',
    );
  }
  async archive(actorId: string, id: string) {
    return this.mutate(
      actorId,
      id,
      'USER_ARCHIVE',
      { status: 'ARCHIVED', deletedAt: new Date() },
      true,
    );
  }
  async reset(actorId: string, id: string, password: string) {
    return this.mutate(
      actorId,
      id,
      'USER_PASSWORD_RESET',
      { passwordHash: await hashPassword(password) },
      true,
    );
  }
  private async mutate(
    actorId: string,
    id: string,
    action: string,
    data: Prisma.UserUpdateInput,
    revoke = false,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
      const exists = await tx.user.findFirst({ where: { id, role: 'USER', deletedAt: null } });
      if (!exists) throw new NotFoundException();
      const user = await tx.user.update({ where: { id }, data, select: userSelect });
      if (revoke || (typeof data.phone === 'string' && data.phone !== exists.phone))
        await tx.refreshSession.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      await audit(tx, actorId, action, 'User', id);
      return user;
    });
  }
}
