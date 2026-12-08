# Architecture and invariants

The application is a modular monolith. HTTP controllers handle DTOs, request context, cookies and transport. Application services own authorization decisions, workflows and transactions. Prisma, S3 and BullMQ adapters own infrastructure access. Dependency injection supplies the adapters. Shared query predicates implement the learning domain rules directly in PostgreSQL; no authorization cache is used.

`src/modules/domain.modules.ts` declares the Auth, Users, Permissions, Categories, Lessons, Media, Learning, System and Health Nest modules. System composes dashboard, settings and audit services. `src/infrastructure/infrastructure.module.ts` supplies typed validated environment, Prisma, private storage, queue and JWT providers. Global guards default to authentication unless a route explicitly declares `Public`; admin routes independently declare `Admin`. Public playback transport performs its own signed-token/session/object checks on every request.

## Database

The initial migration is `prisma/migrations/202612060001_initial/migration.sql`:

| Entity             | Integrity and purpose                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| User               | UUID; unique normalized E.164 phone; two roles; status; access mode/version; soft deletion                                     |
| Category           | UUID; publication status; cover FK; ordering; soft deletion                                                                    |
| Lesson             | Category FK; exclusive current/pending video FKs; publication status; ordering; soft deletion                                  |
| MediaAsset         | Private keys; exact declared size; actual processing metadata; multipart session; upload expiration; owner; processing attempt |
| UserCategoryAccess | Unique `(userId, categoryId)`; grantor FK                                                                                      |
| UserLessonAccess   | Unique `(userId, lessonId)`; grantor FK                                                                                        |
| RefreshSession     | Unique SHA-256 token hash; CSRF hash; rotation family; expiry/revocation                                                       |
| LessonProgress     | Unique `(userId, lessonId)`; owned by the authenticated user                                                                   |
| AuditLog           | Actor FK; explicit non-secret metadata; chronological/entity indexes                                                           |
| SystemSettings     | Singleton `system`; platform name                                                                                              |

SQL CHECK constraints enforce non-empty names/titles, E.164 storage, non-negative ordering/progress, finite duration/seconds and valid sizes. Foreign keys and unique indexes enforce referential integrity. Prisma public selectors exclude password hashes, session hashes and object keys. Byte counts use PostgreSQL BigInt and serialize as decimal strings.

## Authentication

Access JWTs contain subject and session ID, never authoritative roles. The guard loads the current database session and user for every request. A blocked/deleted user, expired/revoked session or changed role is applied immediately. Refresh tokens are random opaque 384-bit values, stored only as SHA-256 digests. Their high entropy makes a slow password hash unnecessary. Passwords use Argon2id, 64 MiB memory, three iterations and independent salts.

Account row locks serialize login/session creation, refresh, logout, password changes and account revocation. Rotation revokes the old session and inserts a new session in the same family. Reuse commits family revocation before returning 401. The client must serialize refresh calls; simultaneous refresh requests intentionally trigger replay protection. Expired/revoked rows are retained until the cleanup retention period has passed.

A rotation-consumed row with `lastUsedAt` can still authorize an unexpired access/playback JWT while a live successor exists in the same family. This prevents another browser tab's refresh from interrupting requests or HLS playback. JWT expiry is unchanged. Logout, replay detection and account credential changes revoke all applicable successors, immediately invalidating old and new JWTs. Unrelated login families cannot reactivate a revoked family.

## Permission semantics

`accessibleLessonWhere` requires an active non-deleted user, published non-deleted lesson/category and READY non-cleaning media. It then permits ALL access, a category grant or a lesson grant. Category lists use `some` with this same predicate, so categories with no visible lesson remain hidden. Lists, direct reads, progress, covers, thumbnails, playback issuance and every HLS segment use these rules.

`PUT /admin/users/:id/access` is a full replacement. A conditional increment of `accessVersion` ensures only one concurrent writer wins. Invalid IDs roll back the version, grants and audit together. ALL requires empty selection arrays; switching back to SELECTED retains only the submitted grants. There are no exclusion rows. To remove one lesson inherited from a category, the client must remove that category grant and submit individual grants for the remaining lessons. Future lessons then require explicit selection for that user. Moving a lesson changes category inheritance immediately; an explicit lesson grant continues to follow that lesson.

## Media workflow

Creation reserves source bytes under a PostgreSQL advisory transaction lock. Private multipart parts have five-minute URLs, fixed sizes and server-generated object keys. Status lists storage-confirmed completed parts so a browser can resume. Completion verifies exact part sequence/sizes and final object size. Confirmed uploads enter UPLOADED state, which is a durable database outbox; API reconciliation retries enqueueing every 30 seconds. BullMQ deduplicates jobs by asset/attempt and automatically retries three times.

The separate worker streams sources to a randomly allocated temporary directory, limits downloaded bytes, calculates SHA-256, validates a MIME-specific signature, probes stream/duration/dimensions, re-encodes a JPEG thumbnail and H.264/AAC HLS. ffprobe/FFmpeg run without a shell, without application secrets in their environment, with file-only protocol access and timeouts. CPU, memory and PID limits are configured on worker containers. Actual duration, checksum and output bytes come from processing.

Each processing execution claims a run ID and writes a unique output prefix. A superseded or stale run cannot finalize another run's media. Output bytes reserve quota before upload; workers check scratch capacity before download. READY and a pending lesson's reference swap commit together. A replacement failure preserves the current working video. Admin preview uses a distinct signed-token purpose and still checks active ADMIN/session status. Physical media deletion is a separate lock-protected cleanup task; normal category/lesson deletion is soft.

## Consistency and operations

PostgreSQL is authoritative for access. Redis contains rate counters and queue state, never permission decisions. All lists paginate server-side; resource views use relation filters and bounded includes instead of N+1 loops. Dashboard statistics are actual database aggregates. Storage usage covers confirmed sources and generated outputs; reservations are reported separately and provider-side multipart/output reconciliation is also required for billing/quota accuracy after crashes. S3 deletion cannot be part of a database transaction, so cleanup marks persist until storage deletion succeeds.

The database pool has ten connections per process and five-second acquisition/connection timeout. Nest shutdown hooks close pools/queues. The worker drains BullMQ on SIGTERM. Process kill or an interrupted output upload can leave orphan output objects. Retried processing removes the prior run's prefix; scheduled cleanup removes unused outputs older than seven days while preserving current READY output. Provider-side inventory must still be monitored before production acceptance.
