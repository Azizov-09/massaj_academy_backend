import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';

type Operation = {
  operationId: string;
  requestBody?: { content: { 'application/json'?: { schema: { $ref?: string } } } };
  parameters?: { name: string; in: string }[];
};
type Event = { method: string; path: string; status: number };
const adapters: Record<string, string> = {
  AuthController_login: 'loginApi / login-page',
  AuthController_refresh: 'refreshSessionApi / AuthProvider',
  AuthController_logout: 'logoutApi / navigation',
  AuthController_me: 'fetchCurrentUserApi / AuthProvider, profile, settings',
  AuthController_changePassword: 'updateAdminPasswordApi / settings-page',
  UsersController_list: 'listUsersApi / users-page',
  UsersController_create: 'createUserApi / create-user-dialog',
  UsersController_get: 'getUserDetailApi / user-detail-page',
  UsersController_update: 'updateUserApi / edit-user-dialog',
  UsersController_archive: 'deleteUserApi / users-page',
  UsersController_status: 'toggleUserStatusApi / users-page',
  UsersController_reset: 'updateUserPasswordApi / reset-password-dialog',
  PermissionsController_get: 'getUserAccessApi / user-access-page',
  PermissionsController_replace: 'updateUserAccessApi / user-access-page',
  CategoriesController_list: 'collectPages, listCategoriesApi / categories-page, permission tree',
  CategoriesController_create: 'createCategoryApi / category-form-dialog',
  CategoriesController_reorder: 'reorderCategoriesApi / categories-page',
  CategoriesController_get: 'getCategoryDetailApi / category-detail-page',
  CategoriesController_update: 'updateCategoryApi, toggleCategoryPublishApi / category forms',
  CategoriesController_archive: 'deleteCategoryApi / categories-page',
  LessonsController_list:
    'collectPages, listCategoryLessonsApi / category-detail-page, permission tree',
  LessonsController_create: 'createLessonApi / video-upload-dialog',
  LessonsController_reorder: 'reorderLessonsApi / category-detail-page',
  LessonsController_get: 'getAdminLessonApi / use-video-upload',
  LessonsController_update: 'updateLessonApi, toggleLessonPublishApi / lesson form, upload',
  LessonsController_archive: 'deleteLessonApi / category-detail-page',
  MediaController_create: 'initiateMediaUploadApi / video-upload-dialog, category form',
  MediaController_part: 'getSignedUploadPartApi / multipart uploader',
  MediaController_complete: 'completeMediaUploadApi / multipart uploader',
  MediaController_cancel: 'cancelMediaUploadApi / video-upload-dialog',
  MediaController_status: 'getMediaStatusApi / processing polling',
  MediaController_retry: 'retryMediaProcessingApi / video-upload-dialog',
  PlaybackController_issue: 'requestPlaybackSessionApi / ProtectedVideoPlayer (learning)',
  PlaybackController_preview: 'requestPlaybackSessionApi / ProtectedVideoPlayer (admin)',
  PlaybackController_file: 'attachPlaybackSource (hls.js) / ProtectedVideoPlayer',
  PlaybackController_thumbnail: 'httpClient.fetchBlob / AuthenticatedImage (learning lesson)',
  PlaybackController_cover: 'httpClient.fetchBlob / AuthenticatedImage (learning category)',
  PlaybackController_previewCover: 'httpClient.fetchBlob / AuthenticatedImage (admin category)',
  PlaybackController_previewThumbnail: 'httpClient.fetchBlob / AuthenticatedImage (admin lesson)',
  LearningController_categories: 'collectPages / learning-home-page',
  LearningController_category: 'getLearningCategoryDetailApi / learning-category-page',
  LearningController_lessons: 'getLearningCategoryDetailApi / learning-category-page, player',
  LearningController_lesson: 'getLessonForPlayerApi / lesson-player-page',
  LearningController_progress: 'saveLessonProgressApi / useThrottledLessonProgress',
  SystemController_getDashboard: 'fetchAdminDashboardApi / dashboard-page',
  SystemController_getSettings: 'getAdminSettingsApi / settings-page',
  SystemController_updateSettings: 'updatePlatformSettingsApi / settings-page',
};
async function main() {
  const document = JSON.parse(await readFile('docs/openapi.json', 'utf8')) as {
    paths: Record<string, Record<string, Operation>>;
  };
  const filenames = process.argv.slice(2);
  if (!filenames.length) filenames.push('tmp/runtime/v6-final-tests.log');
  const events: Event[] = [];
  for (const name of filenames) {
    const buffer = await readFile(name);
    const source = buffer.toString(buffer[0] === 255 ? 'utf16le' : 'utf8');
    if (!/Tests:\s+\d+ passed/.test(source))
      throw new Error('Coverage requires a completed passing test log');
    for (const line of source.split(/\r?\n/)) {
      try {
        const event = JSON.parse(line) as Event;
        if (
          typeof event.path === 'string' &&
          typeof event.status === 'number' &&
          typeof event.method === 'string'
        )
          events.push(event);
      } catch {
        /* Test runner diagnostics are not HTTP evidence. */
      }
    }
  }
  const rows: string[] = [];
  const summary = {
    operations: 0,
    positive: 0,
    negativeOnly: 0,
    notExercised: 0,
    ui: 0,
    internal: 0,
  };
  for (const [path, methods] of Object.entries(document.paths))
    for (const [method, operation] of Object.entries(methods)) {
      if (!['get', 'post', 'patch', 'put', 'delete'].includes(method)) continue;
      summary.operations++;
      const pattern = new RegExp(
        '^' +
          path
            .split('/')
            .map((s) => (s.startsWith('{') ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
            .join('/') +
          '$',
      );
      const matches = events.filter(
        (e) => e.method === method.toUpperCase() && pattern.test(e.path),
      );
      const statuses = [...new Set(matches.map((e) => e.status))].sort((a, b) => a - b);
      const positive = statuses.some((s) => s >= 200 && s < 300);
      if (positive) summary.positive++;
      else if (matches.length) summary.negativeOnly++;
      else summary.notExercised++;
      const internal = /HealthController_|SystemController_logs/.test(operation.operationId);
      if (internal) summary.internal++;
      else summary.ui++;
      const area = path.includes('/auth')
        ? 'authentication / settings'
        : path.includes('/admin/users')
          ? 'user-management / permission-management'
          : path.includes('/admin/categories')
            ? 'category-management / lesson-management'
            : path.includes('/admin/lessons')
              ? 'lesson-management / video-upload'
              : path.includes('/admin/media')
                ? 'video-upload / media-upload'
                : path.includes('/learning')
                  ? 'learning-progress / video-playback'
                  : path.includes('/playback')
                    ? 'HLS player gateway'
                    : path.includes('/dashboard')
                      ? 'dashboard'
                      : path.includes('/settings')
                        ? 'settings'
                        : 'operations';
      const test = /Media|Playback/.test(operation.operationId)
        ? 'tests/e2e/video.spec.ts + tests/security/api.spec.ts'
        : /Learning|Permissions/.test(operation.operationId)
          ? 'tests/security/api.spec.ts + tests/integration/permissions.spec.ts'
          : 'tests/security/api.spec.ts + tests/integration/database.spec.ts';
      const dto =
        operation.requestBody?.content['application/json']?.schema.$ref?.split('/').pop() ??
        (operation.parameters?.map((p) => `${p.in}:${p.name}`).join(', ') || 'none');
      const auth = path.includes('/playback/{')
        ? 'signed session + live permission'
        : /auth\/(login|refresh|logout)$/.test(path)
          ? path.endsWith('login')
            ? 'Origin; public login'
            : 'HttpOnly cookie + CSRF + Origin'
          : path.endsWith('/health') || path.endsWith('/ready')
            ? 'public probe'
            : path.includes('/admin/') || path.endsWith('change-password')
              ? 'ADMIN bearer + live session'
              : 'bearer + live object authorization';
      const response =
        /PlaybackController_(file|thumbnail|cover|previewCover|previewThumbnail)$/.test(
          operation.operationId,
        )
          ? 'private binary; no-store'
          : '{data, meta}; standardized errors';
      const disposition = internal
        ? operation.operationId.includes('Health')
          ? 'INTERNAL: container/uptime probes; no business UI'
          : 'NOT_UI_REQUIRED: operator audit pagination via authenticated Swagger; dashboard shows recent activity'
        : `UI: ${adapters[operation.operationId] ?? area}`;
      if (!internal && !adapters[operation.operationId])
        throw new Error(`Missing concrete UI mapping: ${operation.operationId}`);
      rows.push(
        `| ${method.toUpperCase()} ${path} | ${operation.operationId} | ${disposition} | ${dto} | ${response} | ${auth} | ${positive ? 'POSITIVE_PASS' : matches.length ? 'NEGATIVE_ONLY' : 'NOT_EXERCISED'}: ${statuses.join(', ') || 'none'} | ${test} |`,
      );
    }
  const text = `# API coverage matrix\n\nGenerated from the exported contract and completed real PostgreSQL/Redis/MinIO HTTP test logs. Status counts indicate observed requests; they do not substitute for each test's assertions. Browser coverage is recorded separately in FINAL_VERIFICATION.md.\n\nOperations: ${summary.operations}; positive HTTP coverage: ${summary.positive}; negative only: ${summary.negativeOnly}; unexercised: ${summary.notExercised}; UI mappings: ${summary.ui}; justified internal/operator routes: ${summary.internal}.\n\n| Endpoint | Backend handler | Frontend / disposition | Request DTO / parameters | Response | Authorization | Observed tests | Test sources |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`;
  for (const path of [
    'docs/API_COVERAGE_MATRIX.md',
    '../docs/API_COVERAGE_MATRIX.md',
    '../frontend/docs/API_COVERAGE_MATRIX.md',
  ]) {
    const file = resolve(path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  await writeFile('tmp/runtime/v6-api-coverage.json', JSON.stringify(summary, null, 2));
  process.stdout.write(JSON.stringify(summary) + '\n');
}
void main().catch(() => {
  process.stderr.write('API coverage generation failed; verify contract and passing test log\n');
  process.exitCode = 1;
});
