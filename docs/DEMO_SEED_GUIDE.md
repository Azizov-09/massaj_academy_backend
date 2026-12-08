# Development demo seed

Run from `D:\MASSAJ-ACADEMY\backend` after migrations, private storage initialization and API/worker startup:

```powershell
npm run seed:demo
```

The seeder only accepts NODE_ENV=development, the dedicated loopback Academy database on port 15432, database academy, its actual `tmp/runtime/postgres` cluster, local API origin and academy-private bucket. Production and unrelated local databases are rejected. `tests/unit/demo-safety.spec.ts` covers these guards.

It creates one isolated DEMO_ADMIN, 20 synthetic USER accounts, six Uzbek demo categories and 18 published lessons. Every lesson has its own real private media asset processed through signed multipart upload, BullMQ, FFmpeg, HLS, thumbnail/duration/checksum and READY verification. Three short synthetic source variants are generated locally. All descriptions explicitly identify the content as synthetic test material, not medical instruction. Categories use the existing cover fallback. Draft/PROCESSING/FAILED behavior is exercised by isolated real workflow tests rather than fake public demo statuses.

Scenarios: ALL, one CATEGORY, one LESSON, multiple categories, mixed category/lesson, no access, BLOCKED and ARCHIVED. Remaining synthetic users hold individual grants. No SMS is sent.

| Account            | Demo phone    |
| ------------------ | ------------- |
| DEMO_ADMIN         | +998992844859 |
| DEMO_USER_ALL      | +998990407047 |
| DEMO_USER_CATEGORY | +998998333842 |
| DEMO_USER_LESSON   | +998993702257 |
| DEMO_USER_EMPTY    | +998995462568 |
| DEMO_USER_BLOCKED  | +998999471370 |
| DEMO_USER_ARCHIVED | +998997477677 |
| DEMO_USER_MULTIPLE | +998991006658 |
| DEMO_USER_MIXED    | +998992535056 |

Passwords and IDs are only in ignored `tmp/runtime/demo-credentials.json`. Do not put this file in Git, a frontend bundle, a report or a screenshot. To display phone numbers without passwords:

```powershell
$demo = Get-Content tmp/runtime/demo-credentials.json -Raw | ConvertFrom-Json
$demo.admin | Select-Object name,phone
$demo.users | Select-Object name,phone
```

The manifest is written before mutation; a database ownership digest ties it to a registry audit record. A PostgreSQL advisory lock prevents concurrent seed/cleanup runs. The seed creates no duplicate phones and never resets an existing administrator or demo password. The final content/users/grants transaction commits atomically; interrupted uploads remain private, owned staging that a rerun resumes. A completed rerun verifies counts and returns unchanged. Staged unreferenced media are also subject to the existing retention cleanup policy.

Cleanup:

```powershell
npm run seed:demo:cleanup
```

Cleanup archives only registry IDs, revokes their sessions and renames the local credential registry to an archived manifest. It preserves audit history, media and unrelated learners' progress/grants. Physical removal follows the established archive/media retention policy. Cleanup is deliberately not run on the delivered demo set, which remains available for review. After cleanup a new seed creates a new owned set; it does not resurrect archived accounts.

Repeatable checks: run the seed twice; verify the second run reports 20 users/6 categories/18 lessons unchanged. `scripts/verify-persistence.ts --capture` captures a non-secret digest; after a safe owned-service restart, `scripts/verify-persistence.ts` verifies metadata, grants, progress, settings and 54 source/HLS/thumbnail objects.
