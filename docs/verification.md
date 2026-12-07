# Final stabilization and runtime verification

Recorded **7 December 2026, Asia/Tashkent**. **STATUS: BACKEND_API_READY** for local API/frontend integration. Production release acceptance remains incomplete because Docker startup, production HTTPS/storage, image scanning and restore drill have not run.

## Original failures and fixes

The original run had 46 passing unit tests and 39 failed infrastructure-dependent tests. All 39 failed during setup: dedicated Academy PostgreSQL (15432), Redis (16379) and MinIO (19000) were absent; the first visible shared error was ioredis `Connection is closed`. Those assertions had not executed. Existing Windows database/Redis services on other ports were preserved.

After starting separate native Academy infrastructure, real probes exposed an application bug: Prisma 7's PostgreSQL adapter cannot deserialize the `void` returned by `SELECT pg_advisory_xact_lock(...)` (P2010 / UnsupportedNativeDataType). Explicit `::text AS locked` fixes the admin bootstrap and source/output storage quota locks without removing transaction serialization.

Storage initialization also assumed unsupported MinIO APIs: PutBucketCors returned 501 and AbortIncompleteMultipartUpload lifecycle XML returned 400. An explicit development `--minio` initialization mode uses server-level CORS and stale multipart expiry, while generic production S3 retains bucket configuration. Both buckets have no anonymous policy. Shared host test infrastructure credentials now derive from existing `.env` when generating `.env.test`; test resources remain separate. Named dependency preflights identify failures before fixtures mutate. Jest roots exclude ignored build caches. Docker build context now excludes `tmp/` so runtime data, credentials, tools and videos cannot enter image layers.

No architecture rewrite, frontend source edit, old CRM change or old database deletion occurred. The only output outside backend is the explicitly requested identical workspace OpenAPI copy. No original test was removed or weakened; seven real regression checks were added.

## Actual results

| Check                                                       | Result  | Evidence                                                                                                       |
| ----------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| Prisma client generation, strict typecheck                  | PASS    | `npm run typecheck`                                                                                            |
| ESLint                                                      | PASS    | `npm run lint`                                                                                                 |
| Build                                                       | PASS    | `npm run build`                                                                                                |
| Formatting                                                  | PASS    | `npm run format:check`                                                                                         |
| Unit                                                        | PASS    | 46 tests, four suites                                                                                          |
| PostgreSQL integration                                      | PASS    | 14 tests, two suites; migration, CHECK/FK/unique constraints, rollback, inheritance and concurrency            |
| API security                                                | PASS    | 28 tests, one suite; real database/Redis/HTTP                                                                  |
| Video E2E                                                   | PASS    | Four tests, one suite; real MinIO/Redis/FFmpeg, signed HLS, replacement, retry and cancellation                |
| Combined Jest                                               | PASS    | **92/92**, eight suites, no skips; 92.655 seconds                                                              |
| Database migrations                                         | PASS    | Initial migration deployed to dedicated `academy` and `academy_test`; migration table and constraints asserted |
| Live HTTP workflow                                          | PASS    | 22 checks against actual API/worker, including uploaded MP4, duration, thumbnail and HLS bytes                 |
| Dependency audit                                            | PASS    | Exact lockfile, including dev dependencies: zero vulnerabilities                                               |
| OpenAPI export                                              | PASS    | 48 operations / 37 paths / 35 schemas; both outputs byte-identical                                             |
| Docker startup                                              | NOT RUN | No Docker CLI/daemon; no WSL distribution. YAML parsing is not a startup result                                |
| Production TLS, image/OS scan, browser integration, restore | NOT RUN | No production environment; release acceptance still required                                                   |

Local evidence is retained in ignored `tmp/runtime/final-tests-scoped.log`, `runtime-verification.json`, `audit.json` and check logs. Audit JSON was generated by PowerShell and is UTF-16. These files are not committed because runtime logs/data do not belong in source control.

## Infrastructure and architecture

The existing modular monolith retains auth, users, categories, lessons, permissions, media, learning/playback, dashboard, settings, audit and health modules. Controllers validate DTOs and delegate application logic; infrastructure adapters supply Prisma/PostgreSQL, S3 and BullMQ. Ten database entities and one initial migration include foreign keys, composite grants/progress uniqueness and defensive SQL CHECK constraints. Endpoint inventory: [api.md](api.md); architecture: [architecture.md](architecture.md).

| Component        | Actual local service                                                                    |
| ---------------- | --------------------------------------------------------------------------------------- |
| Node/npm         | 24.11.1 / 11.6.2                                                                        |
| PostgreSQL       | 18.1, own cluster `backend/tmp/runtime/postgres`, 127.0.0.1:15432                       |
| Redis-compatible | Memurai 4.2.2 / Redis API 7.4.7, own process/data, 127.0.0.1:16379                      |
| MinIO            | Official source release RELEASE.2025-10-15T17-29-55Z, Go-built locally, 127.0.0.1:19000 |
| Video binaries   | Real FFmpeg 6.1.1 and FFprobe 4.0.2, paths only in ignored environments                 |
| API/worker       | Separate real Node processes, dedicated Redis prefix, API port 3000                     |

These local tool versions demonstrate the workflow; they do not certify production OS/binary patch status. MinIO root credentials are development-only. Production requires least-privilege identities and supported, scanned storage and video binaries.

## Security and video evidence

Real tests cover normalized phone uniqueness, ADMIN/USER login, wrong passwords, blocked old-token rejection, USER admin denial, role/mass assignment rejection, CSRF, account/IP limits, refresh rotation/replay family revocation, logout and password reset revocation. PostgreSQL verifies ALL/category/lesson selection, new lesson inheritance, immediate revoke, hidden draft/processing/deleted content, atomic rollback and optimistic concurrency. Progress is bound to the authenticated user.

Live HTTP verification generated and uploaded a two-second MP4 through a signed multipart part URL, completed upload, dispatched the durable queue job, processed through the separate worker, extracted duration/real JPEG thumbnail, generated HLS, published a lesson and created a real USER. Direct lesson/playback access was denied before the individual grant. After the grant the manifest and segment returned real bytes; unsigned segments were rejected. Revocation denied both existing segment authorization and new playback issuance. Video E2E additionally verifies safe reference replacement, invalid signature/manual retry and multipart cancellation. No claim is made that an authorized viewer cannot save or record delivered video.

## Handoff and remaining acceptance

Live API: `http://localhost:3000/api/v1`; health/readiness at `/health` and `/ready` under that base. Swagger: `http://localhost:3000/api/docs`; live JSON: `http://localhost:3000/api/docs-json`. CORS allowlist is `http://localhost:5173`; credentialed HTTP preflight and scoped HttpOnly/SameSite refresh cookie were verified. Frontend browser integration itself was not performed.

Development admin phone: `+998901000001`; random password only in ignored `tmp/runtime/admin-credentials.json`. Startup/bootstrap commands: [local-windows.md](local-windows.md) and [README](../README.md). Secrets were not committed. No remote push or public deployment occurred.

OpenAPI exports: `D:/MASSAJ-ACADEMY/backend/docs/openapi.json` and `D:/MASSAJ-ACADEMY/docs/openapi.json`. [API_MISMATCHES.md](API_MISMATCHES.md) records frontend mock differences: base URL, envelopes/pagination, CSRF/auth, permission replacement/versioning, multipart upload, HLS renewal, progress, dashboard and settings. Frontend integration must follow the real contract; no frontend source was changed.

Docker remains the outstanding deployment blocker. On a Docker-capable host, stop the native stack before reusing the ports, then run the documented fresh isolated Compose tests and API/worker readiness checks. Production also needs TLS, provider bucket controls, immutable image scans, supported binaries, worker scratch/resource sizing, monitoring and a restore drill; see [deployment.md](deployment.md). API readiness alone does not establish worker health. This local readiness status does not override the original full production definition of done.
