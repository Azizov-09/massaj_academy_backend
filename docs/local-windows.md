# Native Windows development

This fallback was verified because Docker CLI, Docker daemon and WSL distributions are absent. It uses real PostgreSQL, Memurai, MinIO and FFmpeg. Existing Windows PostgreSQL (5432) and Memurai (6379) services are untouched. Academy uses loopback ports 15432, 16379, 19000/19001 and 3000; data, logs, PIDs, local binaries and development credentials are under ignored `backend/tmp/`.

## Start the existing installation

From `D:\MASSAJ-ACADEMY\backend`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1 -InfrastructureOnly
npm run local:provision
npm run db:migrate
node --env-file=.env dist/scripts/init-storage.js --minio
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1
```

Build with `npm run build` after source changes, before launching API/worker. The startup script detects recorded processes; it does not reload already running code. For a restart, inspect the PID files and process command lines before stopping only the matching Academy API/worker. Never stop the existing system services. Do not start native and Docker stacks on the same ports.

The existing development admin phone is `+998901000001`. Its random password is only in ignored `tmp/runtime/admin-credentials.json`. `npm run admin:dev` is a development-only wrapper around the real bootstrap; it refuses to reset an existing credential file. It must never be used for production. For production use the environment-driven instructions in README.

```powershell
node --env-file=.env dist/scripts/verify-runtime.js
npm run test:all
```

The live verification creates records in the dedicated development database and retains them. Evidence excluding credentials is saved to `tmp/runtime/runtime-verification.json`. Jest truncates only `academy_test`, uses Redis DB 15 with a fresh prefix per suite and the `academy-test-private` bucket. Do not point the test environment at another database.

## Prepare a new native installation

Install Node 24, PostgreSQL 18 and a Redis-compatible server (this run used installed Memurai 4.2.2), then `npm ci` and `npm run env:init`. The script defaults to `C:\Program Files\PostgreSQL\18\bin` and `C:\Program Files\Memurai\memurai.exe`; override its parameters if required. Provisioning verifies `SHOW data_directory` matches `backend/tmp/runtime/postgres` before creating either database. Existing databases are preserved.

Place an official-source-built MinIO binary at `tmp/tools/minio.exe`. This run used upstream release `RELEASE.2025-10-15T17-29-55Z`, commit `9e49d5e7a648`, compiled with Go 1.27.4, CGO disabled. With Go installed, the upstream command is:

```powershell
$env:GOBIN = Join-Path (Get-Location) 'tmp\tools'
go install github.com/minio/minio@RELEASE.2025-10-15T17-29-55Z
Remove-Item Env:GOBIN
```

Configure `.env` with absolute `FFMPEG_PATH` and `FFPROBE_PATH` pointing to real executables. The local tools in this installation came from ignored, separately locked `tmp/tools` npm packages `ffmpeg-static@5.3.0` (FFmpeg 6.1.1) and `ffprobe-static@3.1.0` (FFprobe 4.0.2). These are development verification tools, not production image components. Production images must use supported, scanned OS/FFmpeg packages.

Create `.env.test` only if missing:

```powershell
node scripts/init-env.cjs --test
node --env-file=.env.test node_modules/prisma/build/index.js migrate deploy
node --env-file=.env.test dist/scripts/init-storage.js --minio
```

When `.env` exists, test environment generation reuses the local infrastructure passwords and binary paths while selecting a different database, Redis DB and bucket. It refuses to overwrite existing secrets. Separate fresh Docker test projects can generate `.env.test` without `.env`.

MinIO uses server-level `MINIO_API_CORS_ALLOW_ORIGIN`, `MINIO_API_STALE_UPLOADS_EXPIRY=48h` and `MINIO_API_STALE_UPLOADS_CLEANUP_INTERVAL=1h`. Its bucket CORS API returns 501 and its lifecycle parser does not support AbortIncompleteMultipartUpload. Consequently development initialization explicitly uses `--minio`; generic S3 initialization retains the bucket CORS and lifecycle commands. Schedule application media cleanup as described in README as well.

API: `http://localhost:3000/api/v1`; Swagger: `http://localhost:3000/api/docs`; JSON: `http://localhost:3000/api/docs-json`. Frontend allowlist: `http://localhost:5173`. This run verifies HTTP CORS headers; actual browser frontend integration remains a separate step.
