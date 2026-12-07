# REST endpoint inventory

Base path: `/api/v1`. JSON successes are `{ data, meta }`. Paginated meta contains `total`, `page`, `limit`; default limit 20, maximum 100. Validation rejects unknown properties. Errors are `{ error: { code, message, requestId } }`, with validation messages represented as an array. Protected media responses contain bytes rather than a JSON envelope. Unavailable/inaccessible learning objects return 404 to reduce enumeration.

## Authentication

| Method | Path                    | Authorization                                      |
| ------ | ----------------------- | -------------------------------------------------- |
| POST   | `/auth/login`           | Allowed Origin, phone/password, rate limited       |
| POST   | `/auth/refresh`         | Refresh cookie, allowed Origin, CSRF header/cookie |
| POST   | `/auth/logout`          | Refresh cookie, allowed Origin, CSRF header/cookie |
| GET    | `/auth/me`              | Bearer access token                                |
| PATCH  | `/auth/change-password` | ADMIN, old password                                |

## User management — ADMIN

| Method             | Path                        |
| ------------------ | --------------------------- |
| GET, POST          | `/admin/users`              |
| GET, PATCH, DELETE | `/admin/users/:id`          |
| PATCH              | `/admin/users/:id/status`   |
| PATCH              | `/admin/users/:id/password` |
| GET, PUT           | `/admin/users/:id/access`   |

## Content management — ADMIN

| Method             | Path                                    |
| ------------------ | --------------------------------------- |
| GET, POST          | `/admin/categories`                     |
| GET, PATCH, DELETE | `/admin/categories/:id`                 |
| PUT                | `/admin/categories/reorder`             |
| GET, POST          | `/admin/categories/:id/lessons`         |
| PUT                | `/admin/categories/:id/lessons/reorder` |
| GET, PATCH, DELETE | `/admin/lessons/:id`                    |
| POST               | `/admin/lessons/:id/playback`           |

Publish/unpublish through a PATCH `status`. Replace or schedule a replacement through a PATCH `mediaAssetId`. Move a lesson through a PATCH `categoryId`. Reordering accepts a unique `ids` array and changes the order of the submitted subset. For an exact complete order send every active category/lesson ID in that collection. Equal sort positions use UUID as a deterministic tie-breaker.

## Media — ADMIN

| Method | Path                                |
| ------ | ----------------------------------- |
| POST   | `/admin/media/uploads`              |
| POST   | `/admin/media/uploads/:id/parts`    |
| POST   | `/admin/media/uploads/:id/complete` |
| DELETE | `/admin/media/uploads/:id`          |
| GET    | `/admin/media/:id/status`           |
| POST   | `/admin/media/:id/retry`            |

## Learning — active session and resource permission

| Method | Path                                        |
| ------ | ------------------------------------------- |
| GET    | `/learning/categories`                      |
| GET    | `/learning/categories/:id`                  |
| GET    | `/learning/categories/:id/lessons`          |
| GET    | `/learning/categories/:id/cover`            |
| GET    | `/learning/lessons/:id`                     |
| GET    | `/learning/lessons/:id/thumbnail`           |
| POST   | `/learning/lessons/:id/playback`            |
| PUT    | `/learning/lessons/:id/progress`            |
| GET    | `/playback/:id/index.m3u8?token=...`        |
| GET    | `/playback/:id/segment-NNNNNN.ts?token=...` |

Playback URLs use short-lived session-bound credentials and independently recheck authorization on every request.

## System

| Method     | Path                | Authorization                         |
| ---------- | ------------------- | ------------------------------------- |
| GET        | `/admin/dashboard`  | ADMIN                                 |
| GET, PATCH | `/admin/settings`   | ADMIN                                 |
| GET        | `/admin/audit-logs` | ADMIN                                 |
| GET        | `/health`           | Public, liveness                      |
| GET        | `/ready`            | Public, database/Redis/storage checks |

There are no registration, user profile edit or USER password change endpoints. Schemas, statuses, parameters and response types are in [openapi.json](openapi.json).
