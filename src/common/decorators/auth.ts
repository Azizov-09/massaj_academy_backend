import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Request } from 'express';
import { User } from '../../generated/prisma/client';

export const Public = () => SetMetadata('public', true);
export const Admin = () => SetMetadata('admin', true);
export interface Principal {
  user: User;
  sessionId: string;
}
export type AuthRequest = Request & { principal: Principal; requestId: string };
export const Current = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal =>
    ctx.switchToHttp().getRequest<AuthRequest>().principal,
);
