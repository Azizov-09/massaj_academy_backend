# Frontend integration

The frontend mock handoff differs from the real API. Resolve the mappings in [API_MISMATCHES.md](API_MISMATCHES.md) against the identical OpenAPI exports in `backend/docs/openapi.json` and workspace `docs/openapi.json`. No frontend source was changed during stabilization.

No frontend file has been modified. The frontend consumes `/api/v1` and [openapi.json](openapi.json); generate types from this file in the frontend's own workflow. Treat all titles, descriptions and names as plain text and escape them when rendering. Never render them through an unescaped HTML API.

## Login, refresh and logout

Use an exact allowed Origin and `credentials: 'include'` for authentication requests. Local origin defaults to `http://localhost:5173`; change `CORS_ORIGINS` for another development port. API responses return `data.accessToken`, `data.expiresIn`, `data.csrfToken`. The refresh token is only in a scoped HttpOnly cookie; production cookies use Secure and SameSite=Strict. Frontend and API must share a site in production, for example `academy.example.uz` and `api.example.uz`, both HTTPS. Cross-site deployment needs a deliberate cookie/CSRF design change.

```ts
const response = await fetch(`${api}/auth/login`, {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone, password }),
});
const { data } = await response.json();
// Keep the access token in memory. CSRF token may be kept in sessionStorage
// to support restoring a session after a page reload.
```

Protected JSON requests use `Authorization: Bearer <accessToken>`. Refresh/logout requests use the cookies plus `X-CSRF-Token: <csrfToken>`. Store the newly returned CSRF token after every refresh. A single shared promise must serialize refresh calls across concurrent requests; cross-tab coordination is also necessary because replay protection revokes a family on reuse. Do not automatically retry refresh on network ambiguity: a rotation may already have committed. Request a fresh login if session state cannot be recovered safely. Do not store access/refresh tokens in URLs or browser localStorage.

Fetch `/auth/me` for the current role/status. Hiding admin UI is convenience; the backend independently checks roles and objects. USER profile and password fields are display-only. An admin reset/block/archive invalidates access immediately. After an administrator changes their own password, clear application state and require login again.

## Access editor

1. GET `/admin/users/:id/access` to obtain `version`, mode and arrays.
2. Use admin paginated category/lesson endpoints to display all selectable content, including drafts where appropriate.
3. PUT the complete selection with that version:

```json
{
  "version": 3,
  "accessMode": "SELECTED",
  "categoryIds": [],
  "lessonIds": ["18c4a15b-06ba-4d25-a855-88024594c309"]
}
```

4. Replace the local version with the response version. On 409, reload selections and ask the operator to reconcile their unsaved edits.

ALL requires both arrays empty and covers future published content. Category grants also cover future published lessons. To exclude a lesson from a category grant, remove the category ID and submit individual IDs for every remaining chosen lesson. Do not submit a category grant with a visually unchecked child and expect an exclusion. Such a grant still authorizes every published child. The editor must explain that switching to individual grants stops automatic future inheritance for that category.

## Upload and replacement

1. POST `/admin/media/uploads` with `fileName`, exact `sizeBytes`, MIME type, and `kind: 'VIDEO'` or `'COVER'`.
2. Persist the returned media ID for resume. Split the file into returned `partSize` (16 MiB) chunks. For each one-based `partNumber`, request `/uploads/:id/parts` and PUT that binary slice directly to the signed URL. Send the exact slice; the browser supplies Content-Length. These URLs authorize only that multipart part and expire in five minutes.
3. Report local upload progress from bytes sent. GET `/admin/media/:id/status` to retrieve storage-confirmed completed parts, uploaded bytes, errors and processing percentage. On resume upload only missing/changed parts; requesting a replacement part URL is safe.
4. POST `/uploads/:id/complete` after all parts finish. Completion uses storage-confirmed ETags and sizes, so the client cannot forge a completion list. Poll status until READY or FAILED. Upload sessions expire after 24 hours. Cancel via DELETE of the upload session.
5. Create or patch a lesson with `mediaAssetId`. A draft may point to processing media; publishing requires READY current media. To replace a published video, PATCH the new media ID. Until it becomes READY, admin responses expose it as `pendingMediaAsset`; the current `mediaAsset` remains playable. After processing the swap commits atomically. A failed replacement leaves the old reference active. Retry through `/admin/media/:id/retry` after investigating the file/worker issue.
6. Upload cover images through the same flow with `kind: 'COVER'`. Wait for READY, then PATCH the category's `coverAssetId`. Clear it with null. JPEG/PNG/WebP sources are validated and re-encoded to JPEG.

Signed upload URLs must not be logged, persisted as media URLs or exposed to USER clients. Storage needs a browser-reachable HTTPS endpoint and a CORS policy allowing exact frontend origins and PUT. Internal Docker endpoint names are not browser addresses.

## Learning and playback

Learning lists already contain only accessible published READY content. A selected category with no accessible published lesson is intentionally absent. Fetch covers and thumbnails using the Bearer token and convert the response to a temporary browser blob URL; revoke blob URLs when no longer used.

POST `/learning/lessons/:id/playback` with the Bearer token. Pass `data.url` to native HLS or a browser HLS library. The manifest contains signed segment links, so segment fetches do not need an Authorization header. Every segment still performs a live session/user/object check. Do not cache manifests or segments in a service worker, proxy or CDN.

The default playback credential expires after 120 seconds. Renew via the same POST before expiry and reload the source while preserving current playback time. Renew again after an auth refresh, since rotation revokes the old session. Stop playback on 401/404 and reload learning access rather than endlessly retrying. Browser/media buffers already received cannot be revoked. Browser playback cannot guarantee that an authorized viewer is unable to save or record video.

Report progress through PUT `/learning/lessons/:id/progress` with only `watchedSeconds`. Never send `userId`; ownership comes from the session. Positions beyond the processed duration are rejected. Completion is a progress indicator at 95% duration, not tamper-proof certification or proof that a user watched every second.

## Errors and pagination

Read `error.code` for programmatic decisions and `error.requestId` for support. Expected codes include VALIDATION_ERROR, UNAUTHENTICATED, ACCESS_DENIED, NOT_FOUND, CONFLICT, RATE_LIMITED and UNAVAILABLE. Do not show raw logs or stack traces. A 404 learning object can mean inaccessible, unpublished, deleted or missing content.

Paginated endpoints accept `page`, `limit` and optional `search`. Always use server totals; do not infer a user's access from admin counts. `sizeBytes` and dashboard byte totals are decimal strings to avoid JavaScript integer precision loss.
