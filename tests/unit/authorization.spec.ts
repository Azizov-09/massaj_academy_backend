import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { AuthGuard } from '../../src/common/guards/auth.guard';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { Environment } from '../../src/config/env';

describe('Session guard fail-closed behavior', () => {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const env = { JWT_SECRET: 'test' } as Environment;
  let session: Record<string, unknown> | null;
  let request: Record<string, unknown>;
  let admin: boolean;
  let guard: AuthGuard;
  beforeEach(() => {
    admin = false;
    session = {
      id: sessionId,
      userId,
      expiresAt: new Date(Date.now() + 60000),
      revokedAt: null,
      user: { id: userId, status: 'ACTIVE', role: 'USER', deletedAt: null },
    };
    request = { headers: { authorization: 'Bearer token' } };
    const reflector = {
      getAllAndOverride: (key: string) => key === 'admin' && admin,
    } as unknown as Reflector;
    const jwt = {
      verifyAsync: async () => ({ sid: sessionId, sub: userId, purpose: 'access' }),
    } as unknown as JwtService;
    const db = { refreshSession: { findUnique: async () => session } } as unknown as PrismaService;
    guard = new AuthGuard(reflector, jwt, db, env);
  });
  const context = () =>
    ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;
  test('permits active sessions', async () =>
    expect(await guard.canActivate(context())).toBe(true));
  test('rejects missing bearer token', async () => {
    request.headers = {};
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects deleted sessions', async () => {
    session = null;
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects revoked sessions even with a valid JWT', async () => {
    session!.revokedAt = new Date();
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects expired sessions', async () => {
    session!.expiresAt = new Date(0);
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects blocked users with old access tokens', async () => {
    (session!.user as Record<string, unknown>).status = 'BLOCKED';
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects archived users', async () => {
    (session!.user as Record<string, unknown>).deletedAt = new Date();
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });
  test('rejects USER role for admin management', async () => {
    admin = true;
    await expect(guard.canActivate(context())).rejects.toThrow(ForbiddenException);
  });
});
