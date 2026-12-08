import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { ENV, Environment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { QueueService } from '../../infrastructure/queue/queue.service';
import { normalizePhone } from '../../common/utils/phone';
import {
  equalSecret,
  hashPassword,
  hashToken,
  randomToken,
  verifyPassword,
} from '../../common/utils/security';
import { Principal } from '../../common/decorators/auth';
import { Prisma } from '../../generated/prisma/client';
import { userSelect } from '../users/user.select';
import { audit } from '../audit/audit.service';
import { ChangePasswordDto, LoginDto } from './auth.dto';

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyHash = '';
  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    private readonly queue: QueueService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  async onModuleInit() {
    this.dummyHash = await hashPassword(randomToken());
  }
  private sessionData(userId: string, familyId: string = randomUUID()) {
    const refreshToken = randomToken();
    const csrfToken = randomToken();
    return {
      refreshToken,
      csrfToken,
      data: {
        id: randomUUID(),
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        csrfHash: hashToken(csrfToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86400000),
      },
    };
  }
  private async tokens(session: ReturnType<AuthService['sessionData']>) {
    return {
      accessToken: await this.jwt.signAsync(
        { sub: session.data.userId, sid: session.data.id, purpose: 'access' },
        {
          secret: this.env.JWT_SECRET,
          expiresIn: this.env.ACCESS_TTL_SECONDS,
          algorithm: 'HS256',
          issuer: 'massaj-academy',
          audience: 'api',
        },
      ),
      expiresIn: this.env.ACCESS_TTL_SECONDS,
      refreshToken: session.refreshToken,
      csrfToken: session.csrfToken,
    };
  }
  async login(dto: LoginDto) {
    const phone = normalizePhone(dto.phone);
    const key = `${this.queue.prefix}:login-fail:${hashToken(phone)}`;
    const redis = await this.queue.connectedRedis();
    if (Number(await redis.get(key)) >= 8) throw new HttpException('Too many login attempts', 429);
    const user = await this.db.user.findUnique({ where: { phone } });
    const valid = await verifyPassword(user?.passwordHash ?? this.dummyHash, dto.password);
    if (!user || !valid || user.status !== 'ACTIVE' || user.deletedAt) {
      await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n",
        1,
        key,
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    const session = this.sessionData(user.id);
    // Serialize session creation with account blocking and password resets.
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (
        current.status !== 'ACTIVE' ||
        current.deletedAt ||
        current.passwordHash !== user.passwordHash
      )
        throw new UnauthorizedException();
      await tx.refreshSession.create({ data: session.data });
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    });
    await redis.del(key);
    return this.tokens(session);
  }
  async refresh(token: string | undefined, csrf: string) {
    if (!token || token.length > 128) throw new UnauthorizedException();
    const existing = await this.db.refreshSession.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!existing || !equalSecret(existing.csrfHash, hashToken(csrf)))
      throw new UnauthorizedException();
    const next = this.sessionData(existing.userId, existing.familyId);
    const ok = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${existing.userId}::uuid FOR UPDATE`;
      const current = await tx.refreshSession.findUniqueOrThrow({
        where: { id: existing.id },
        include: { user: true },
      });
      if (current.revokedAt) {
        await tx.refreshSession.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return false; // Commit family revocation before returning an error.
      }
      if (
        current.expiresAt <= new Date() ||
        current.user.status !== 'ACTIVE' ||
        current.user.deletedAt
      )
        return false;
      await tx.refreshSession.update({
        where: { id: current.id },
        data: { revokedAt: new Date(), lastUsedAt: new Date() },
      });
      await tx.refreshSession.create({ data: next.data });
      return true;
    });
    if (!ok) throw new UnauthorizedException();
    return this.tokens(next);
  }
  async logout(token: string | undefined, csrf: string) {
    if (token && token.length <= 128) {
      const session = await this.db.refreshSession.findUnique({
        where: { tokenHash: hashToken(token) },
      });
      if (session && equalSecret(session.csrfHash, hashToken(csrf))) {
        await this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${session.userId}::uuid FOR UPDATE`;
          await tx.refreshSession.updateMany({
            where: { familyId: session.familyId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        });
      }
    }
    return { loggedOut: true };
  }
  me(principal: Principal) {
    return this.db.user.findUniqueOrThrow({ where: { id: principal.user.id }, select: userSelect });
  }
  async changePassword(principal: Principal, dto: ChangePasswordDto) {
    if (!(await verifyPassword(principal.user.passwordHash, dto.oldPassword)))
      throw new ForbiddenException('Old password is incorrect');
    if (dto.oldPassword === dto.newPassword)
      throw new BadRequestException('New password must differ from current password');
    const passwordHash = await hashPassword(dto.newPassword);
    await this.db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${principal.user.id}::uuid FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: principal.user.id } });
      if (user.passwordHash !== principal.user.passwordHash) throw new UnauthorizedException();
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.refreshSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await audit(tx, user.id, 'ADMIN_PASSWORD_CHANGE', 'User', user.id);
    });
    return { changed: true, loginRequired: true };
  }
}
