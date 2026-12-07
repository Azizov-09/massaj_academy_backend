# Deployment, backup and restore

Deployment configuration is provided but has not been started in the implementation environment because Docker is unavailable. All acceptance checks in `verification.md` must pass on a Docker-capable host before release.

Real native PostgreSQL/Redis-compatible/MinIO/video verification is documented separately in [local-windows.md](local-windows.md). Development MinIO uses server-level CORS and stale multipart expiry; `storage-init --minio` avoids unsupported bucket APIs. Production S3 configuration must still apply the CORS and lifecycle policies below.

## Production environment

Use `compose.production.yaml` separately from development Compose. It runs migration tooling, a non-root API, a non-root resource-limited worker, and an HTTPS Nginx edge. PostgreSQL, Redis and S3 are external private production services. Dev MinIO root credentials are never a production recommendation.

Provision:

- A private PostgreSQL 18 database with TLS, backups and a distinct migration owner. Use `docker/runtime-database-role.sql` as the runtime-role starting point, then set its password through the secret manager. Runtime permissions exclude DDL and Prisma migration metadata. Use the database owner for all migrations and default grants.
- Private authenticated Redis with TLS where appropriate, AOF persistence, `noeviction`, sufficient memory, and no public network exposure. Use a dedicated logical database and the Academy key prefix. Redis stores job and brute-force state, so monitor both availability and memory pressure.
- A private S3-compatible bucket with no public bucket policy/ACL and, on AWS, all Block Public Access controls enabled. Create a least-privilege bucket-specific identity using `docker/storage-policy.json` after substituting the real bucket ARN. Enable provider encryption at rest and server access auditing without credential-bearing query strings. Bucket creation/configuration belongs to infrastructure tooling, not the runtime identity.
- Exact browser PUT CORS configuration based on `docker/storage-cors.json`. Apply a lifecycle rule aborting incomplete multipart uploads after two days. Do not expire ready media by a blanket lifecycle rule.
- Host storage capacity for worker scratch, sized for the maximum source plus generated HLS and concurrent jobs. Mount a quota-controlled volume at `/tmp`. Choose upload maximum, worker concurrency, timeout, quota and disk allocation together. A 10 GiB source may need substantially more than 10 GiB of scratch and stored output.

Set all `.env.example` values via your deployment secret manager. Additional production variables: `MIGRATION_DATABASE_URL`, `TLS_CERTIFICATE_ROOT`, `ACME_WEBROOT`. The public API and storage upload URL must be HTTPS; CORS origins must be exact HTTPS origins. JWT secrets must be independent random values of at least 48 characters. Runtime `DATABASE_URL` uses the restricted identity; only the migration job gets the owner identity. Never put secrets in source, images, PR bodies or command arguments.

Configure `docker/nginx.production.conf` with your actual server name and certificate paths. Obtain an initial ACME certificate through an existing edge or standalone ACME validation; mount the resulting certificate directory read-only. Run a scheduled renewal on the host and reload Nginx after successful renewal. The config permits TLS 1.2/1.3, sends HSTS and strips query strings from access logs. Error logging is reduced to critical severity to avoid recording playback credentials. Restrict API access to this edge and keep `TRUST_PROXY_HOPS=1`; don't trust forwarded headers from arbitrary direct clients.

```sh
docker compose -f compose.production.yaml build --pull
docker compose -f compose.production.yaml run --rm migrate
docker compose -f compose.production.yaml up -d --wait api worker nginx
```

Bootstrap admin with the tooling service and injected environment values, as shown in README. Run cleanup with:

```sh
docker compose -f compose.production.yaml run --rm migrate node dist/scripts/cleanup-media.js
```

The migration service uses owner credentials; for cleanup/bootstrap, override DATABASE_URL with the runtime identity where practical. Prefer a dedicated operational job definition with only its required secrets rather than exposing all migration credentials to scheduled work.

Readiness is `/api/v1/ready` (PostgreSQL, Redis and bucket access). Liveness is `/api/v1/health`. Observe worker queue age, failed/stalled jobs, processing duration, retry rate, S3 storage and unfinished multipart size, worker scratch capacity, database pool pressure, API error rate and backup age. Add an external alert for worker inactivity; API readiness alone does not prove an FFmpeg worker is running. Worker shutdown drains current jobs; set a sufficient deployment grace period for your file-size policy. If forcibly stopped, BullMQ retries a stalled job.

Images use maintained major/minor upstream tags and package dependencies use an exact npm lockfile. Before release, resolve approved image digests, scan the resulting images/FFmpeg/OS packages and deploy those immutable digests. The source-built development MinIO release is not a substitute for a supported production storage service. Upstream references: [Node LTS schedule](https://github.com/nodejs/Release), [Prisma supported versions](https://www.prisma.io/docs/versioning-and-support), [PostgreSQL 18 release notes](https://www.postgresql.org/docs/18/release-18-7.html), [Redis version support](https://redis.io/docs/latest/operate/oss_and_stack/install/version-mgmt/), [MinIO security source release](https://github.com/minio/minio/releases/tag/RELEASE.2025-10-15T17-29-55Z).

## Backups

For local Compose, run `sh scripts/backup.sh` from a shell with Docker access. It creates a PostgreSQL custom-format dump under `backups/` with restrictive permissions. That directory is ignored by Git and Docker. Production should use encrypted provider snapshots plus point-in-time recovery; define an owner, retention and recovery objectives. Never rely solely on a database dump: objects are stored separately.

Enable private object-storage versioning/replication or immutable backup to a separate account. Record a storage inventory alongside database backup timestamps. Coordinate backups to ensure every referenced object in a restored database is available. Back up metadata, secrets through the secret manager's recovery procedure, Nginx configuration and migration version. Never copy unencrypted database or object archives into the repository.

## Restore drill

1. Stop API, worker and cleanup jobs. Restore into an isolated PostgreSQL database and private bucket, never directly over the only working production copy.
2. Validate the backup manifest and checksums. Restore objects/versions first; verify the current HLS, source and thumbnail keys referenced by the database exist.
3. Restore the custom dump using the database owner, for example:

```sh
docker compose exec -T postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < backups/academy-RESTORE_TIMESTAMP.dump
```

4. Apply migrations and runtime grants, then revoke all restored refresh sessions (`UPDATE "RefreshSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL;`) before exposing traffic. Rotate signing keys if the incident involved secrets. Do not restore old active browser sessions.
5. Use an empty dedicated Redis namespace for queues/rate state. Reset any interrupted PROCESSING assets to UPLOADED and increment `processingAttempt` after confirming no old worker is running. The API's database reconciliation then recreates their jobs. Preserve READY media and current lesson references.
6. Verify health/readiness, administrator login, USER isolation, permission revoke, real HLS manifest/segment denial, upload and processing in the isolated environment. Record elapsed recovery time and results. Switch traffic only after acceptance.

## CI placement

`.github/workflows/ci.yml` is inside `backend` to honor the requested write boundary. GitHub automatically discovers it if `backend` is the repository root. If this workspace is later made a monorepo, the repository maintainer must place the workflow at the repository's root `.github/workflows` and set `working-directory: backend` plus the lockfile cache path. No file outside `backend` was created for this task.
