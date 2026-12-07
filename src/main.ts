import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp, openapiDocument } from './bootstrap';
import { ENV, Environment } from './config/env';

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: new ConsoleLogger({ json: true }),
  });
  configureApp(app);
  const env = app.get<Environment>(ENV);
  if (env.NODE_ENV !== 'production') SwaggerModule.setup('api/docs', app, openapiDocument(app));
  await app.listen(env.PORT, '0.0.0.0');
}
void main().catch(() => {
  process.stderr.write('API startup failed; verify environment and dependencies\n');
  process.exit(1);
});
