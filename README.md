# MASSAJ ACADEMY backend

Private video education API built as a NestJS modular monolith with strict TypeScript, PostgreSQL/Prisma, Redis/BullMQ, private S3 storage and an isolated FFmpeg worker. Source and deployment configuration live in `backend/`; OpenAPI is also exported to `../docs/openapi.json` for handoff. The frontend and the existing CRM are independent.

See the [verification report](docs/verification.md) for local infrastructure, authorization and video results.

Start the local API/worker with `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1`, then seed the initial administrator with `npm run seed:admin`.

## Requirements

- Node.js 24 LTS and npm (exact dependencies are in `package-lock.json`).
- Docker Engine/Desktop with Compose v2; Linux containers.
- For running outside containers: PostgreSQL 18, Redis-compatible server, private S3/MinIO, FFmpeg and ffprobe with libx264/AAC support. The verified Windows fallback uses Memurai (Redis API 7.4.7).

## Local start

Run from `D:\MASSAJ-ACADEMY\backend` in PowerShell:

```powershell
npm ci
npm run env:init
docker compose up -d --build --wait
```

`env:init` creates `.env` with random secrets and refuses to overwrite an existing file. Secrets are excluded from version control and Docker builds. MinIO is built from the upstream security release because its corresponding community image is not published. The first build requires network access and can take several minutes.

Local addresses:

| Service             | Address                               |
| ------------------- | ------------------------------------- |
| REST API            | `http://localhost:3000/api/v1`        |
| Swagger             | `http://localhost:3000/api/docs`      |
| Readiness           | `http://localhost:3000/api/v1/ready`  |
| PostgreSQL          | `127.0.0.1:15432`                     |
| Redis               | `127.0.0.1:16379`                     |
| MinIO API / console | `127.0.0.1:19000` / `127.0.0.1:19001` |

Infrastructure ports are bound to loopback and use dedicated Academy ports. Optional HTTP proxy: `docker compose --profile proxy up -d nginx` (`127.0.0.1:8080`).

For API development on the host, start dependencies and migrations, then the API and worker:

```powershell
docker compose up -d --build --wait postgres redis minio storage-init migrate
npm run dev
# In a second terminal:
npm run worker:dev
```

## First administrator

For the existing Windows native installation, use the [native startup instructions](docs/local-windows.md). Docker is unavailable on the current machine; those instructions start dedicated Academy processes and retain development data.

No default password is hardcoded in source. Configure `ADMIN_FIRST_NAME`, `ADMIN_LAST_NAME`, `ADMIN_PHONE`, and `ADMIN_PASSWORD` (16–128 mixed-character strong password) in `.env` or a secret manager before running the seeder. The idempotent seeder skips without modifying an existing ADMIN account and refuses to promote any non-ADMIN user or duplicate admin. API user-management routes can only create and modify USER accounts.

On the host, with `.env` configured and migrations applied:

```powershell
npm run seed:admin
```

To explicitly reset the configured administrator password from `.env` and revoke all active administrator sessions:

```powershell
npm run admin:reset-password
```

For containers, pass existing environment values without embedding secrets in command arguments:

```powershell
docker compose run --rm -e ADMIN_PHONE -e ADMIN_PASSWORD -e ADMIN_FIRST_NAME -e ADMIN_LAST_NAME migrate npm run seed:admin
```

Remove temporary secret environment overrides from interactive shells after use. Administrator password changes revoke every existing refresh session.

## Checks

```powershell
npm run build
npm run typecheck
npm run lint
npm test
npm audit --audit-level=moderate
```

Real database, storage, queue and HTTP security tests use isolated test resources. A fresh test Compose project is required; its PostgreSQL database must be `academy_test`, its Redis DB must be 15 and its bucket must be `academy-test-private`. Tests refuse to run against another database or bucket. They truncate **only the designated test database** and assign a fresh Redis namespace per suite.

```powershell
node scripts/init-env.cjs --test
docker compose --env-file .env.test -p massaj-academy-test up -d --build --wait postgres redis minio storage-init migrate
docker compose --env-file .env.test -p massaj-academy-test --profile test run --rm --build tests
```

The test runner includes unit, PostgreSQL integration, API security and actual upload/FFmpeg/HLS E2E suites. It does not substitute mocks for PostgreSQL, Redis or MinIO. Fixture metadata in authorization tests is supplemented by real uploaded video in the video suite. Stop a development Compose project before starting a test project on the same host ports.

For host execution with `.env.test` and the test infrastructure running, install FFmpeg and execute `npm run test:integration`, `npm run test:security`, and `npm run test:e2e`.

## Contract and maintenance

```powershell
npm run db:migrate
npm run openapi:export
npm run media:cleanup
```

OpenAPI export requires environment validation but no live infrastructure. Identical outputs: [docs/openapi.json](docs/openapi.json) and `../docs/openapi.json`. To use a test environment for export in PowerShell, set `$env:DOTENV_CONFIG_PATH='.env.test'` for the command, then remove that shell variable.

The cleanup command deletes media with no category/current lesson/pending lesson references after seven days, removes stale unused processing outputs, marks each unreferenced record under a row lock and safely resumes failed object deletions. Archived content remains retained unless explicitly purged. To permanently purge lessons/categories archived at least 30 days ago, invoke `npm run media:cleanup -- --purge-archived`; this also removes their progress/access rows and frees their media for subsequent cleanup. Expired refresh records are retained beyond expiration for reuse detection, then removed.

Further documentation: [architecture](docs/architecture.md), [endpoint list](docs/api.md), [frontend integration](docs/frontend.md), [security](docs/security.md), [deployment and restore](docs/deployment.md).
