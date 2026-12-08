import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ENV, Environment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuthRequest } from '../decorators/auth';
import { isSessionActive } from '../utils/session';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly db: PrismaService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  async canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>('public', [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    let payload: { sub: string; sid: string; purpose: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7), {
        secret: this.env.JWT_SECRET,
        algorithms: ['HS256'],
        issuer: 'massaj-academy',
        audience: 'api',
      });
    } catch {
      throw new UnauthorizedException();
    }
    if (
      payload.purpose !== 'access' ||
      typeof payload.sid !== 'string' ||
      typeof payload.sub !== 'string'
    )
      throw new UnauthorizedException();
    const session = await this.db.refreshSession.findUnique({
      where: { id: payload.sid },
      include: { user: true },
    });
    if (
      !session ||
      session.userId !== payload.sub ||
      !(await isSessionActive(this.db, session)) ||
      session.user.status !== 'ACTIVE' ||
      session.user.deletedAt
    )
      throw new UnauthorizedException();
    if (
      this.reflector.getAllAndOverride<boolean>('admin', [
        context.getHandler(),
        context.getClass(),
      ]) &&
      session.user.role !== 'ADMIN'
    )
      throw new ForbiddenException();
    request.principal = { user: session.user, sessionId: session.id };
    return true;
  }
}
