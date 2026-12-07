import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { json, urlencoded, Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { ENV, Environment } from './config/env';
import { ErrorFilter } from './common/filters/error.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { createLogger } from './infrastructure/logging/logger';
import { addResponseContracts } from './common/openapi.contract';

export function configureApp(app: NestExpressApplication) {
  const env = app.get<Environment>(ENV);
  const logger = createLogger();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  app.use((req: Request & { requestId?: string }, res: Response, next: NextFunction) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('Cache-Control', 'no-store');
    const start = Date.now();
    res.on('finish', () =>
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        },
        'request',
      ),
    );
    if (
      env.NODE_ENV === 'production' &&
      !req.secure &&
      !['/api/v1/health', '/api/v1/ready'].includes(req.path)
    ) {
      res.status(403).json({
        error: { code: 'HTTPS_REQUIRED', message: 'HTTPS is required', requestId: req.requestId },
      });
      return;
    }
    next();
  });
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.enableCors({
    origin: env.CORS_ORIGINS.split(','),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-Id'],
  });
  app.use(json({ limit: '256kb' }));
  app.use(urlencoded({ extended: false, limit: '16kb' }));
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      forbidUnknownValues: true,
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(new ErrorFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.enableShutdownHooks();
}

export function openapiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('MASSAJ ACADEMY API')
    .setDescription(
      'Private learning API. See docs/frontend.md for cookies, playback and upload flows. BigInt byte counts are decimal strings.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .addCookieAuth('refresh')
    .build();
  return addResponseContracts(SwaggerModule.createDocument(app, config));
}
