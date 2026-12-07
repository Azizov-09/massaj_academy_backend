import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import { AuthRequest } from '../decorators/auth';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');
  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AuthRequest>();
    let status = error instanceof HttpException ? error.getStatus() : 500;
    if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.too.large')
      status = 413;
    if (
      error &&
      typeof error === 'object' &&
      'type' in error &&
      error.type === 'entity.parse.failed'
    )
      status = 400;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002' || error.code === 'P2034') status = 409;
      if (error.code === 'P2025') status = 404;
      if (error.code === 'P2003') status = 400;
    }
    const codes: Record<number, string> = {
      400: 'VALIDATION_ERROR',
      401: 'UNAUTHENTICATED',
      403: 'ACCESS_DENIED',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      413: 'PAYLOAD_TOO_LARGE',
      429: 'RATE_LIMITED',
      503: 'UNAVAILABLE',
    };
    const response = error instanceof HttpException ? error.getResponse() : undefined;
    const message =
      typeof response === 'string'
        ? response
        : response && 'message' in response
          ? (response as { message: unknown }).message
          : status === 409
            ? 'Resource conflict'
            : status === 404
              ? 'Resource not found'
              : status < 500
                ? 'Invalid request'
                : 'Internal server error';
    if (status >= 500)
      this.logger.error(
        JSON.stringify({
          requestId: req.requestId,
          status,
          type: error instanceof Error ? error.name : 'UnknownError',
        }),
      );
    if (!res.headersSent)
      res.status(status).json({
        error: { code: codes[status] ?? 'INTERNAL_ERROR', message, requestId: req.requestId },
      });
    else res.end();
  }
}
