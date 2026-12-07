import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { AppModule } from '../src/app.module';
import { configureApp, openapiDocument } from '../src/bootstrap';

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    bodyParser: false,
  });
  configureApp(app);
  const contract = JSON.stringify(openapiDocument(app), null, 2);
  for (const destination of [resolve('docs/openapi.json'), resolve('../docs/openapi.json')]) {
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, contract);
  }
  await app.close();
  process.stdout.write(
    'Exported identical backend/docs/openapi.json and workspace docs/openapi.json\n',
  );
}
void main().catch(() => {
  process.stderr.write('OpenAPI export failed\n');
  process.exit(1);
});
