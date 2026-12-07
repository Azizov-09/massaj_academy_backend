import type {
  OpenAPIObject,
  SchemaObject,
  ReferenceObject,
} from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
type ApiSchema = SchemaObject | ReferenceObject;

const string: SchemaObject = { type: 'string' };
const integer: SchemaObject = { type: 'integer' };
const number: SchemaObject = { type: 'number' };
const uuid: SchemaObject = { type: 'string', format: 'uuid' };
const date: SchemaObject = { type: 'string', format: 'date-time' };
const bytes: SchemaObject = {
  type: 'string',
  pattern: '^[0-9]+$',
  description: 'Decimal byte count (BigInt)',
};
const ref = (name: string): ReferenceObject => ({ $ref: `#/components/schemas/${name}` });
const array = (items: ApiSchema): SchemaObject => ({ type: 'array', items });
const object = (properties: Record<string, ApiSchema>): SchemaObject => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
});
const status: SchemaObject = { type: 'string', enum: ['DRAFT', 'PUBLISHED'] };
const mediaStatus: SchemaObject = {
  type: 'string',
  enum: ['UPLOADING', 'UPLOADED', 'PROCESSING', 'READY', 'FAILED'],
};

export function addResponseContracts(document: OpenAPIObject) {
  document.components ??= {};
  document.components.schemas ??= {};
  Object.assign(document.components.schemas, {
    User: object({
      id: uuid,
      firstName: string,
      lastName: string,
      phone: { ...string, pattern: '^\\+[1-9][0-9]{7,14}$' },
      role: { type: 'string', enum: ['ADMIN', 'USER'] },
      status: { type: 'string', enum: ['ACTIVE', 'BLOCKED', 'ARCHIVED'] },
      accessMode: { type: 'string', enum: ['ALL', 'SELECTED'] },
      accessVersion: integer,
      lastLoginAt: { ...date, nullable: true },
      createdAt: date,
      updatedAt: date,
    }),
    Category: object({
      id: uuid,
      title: string,
      description: { ...string, nullable: true },
      coverAssetId: { ...uuid, nullable: true },
      sortOrder: integer,
      status,
      createdAt: date,
      updatedAt: date,
    }),
    Media: object({
      id: uuid,
      kind: { type: 'string', enum: ['VIDEO', 'COVER'] },
      originalFileName: string,
      mimeType: string,
      sizeBytes: bytes,
      durationSeconds: { ...number, nullable: true },
      processingStatus: mediaStatus,
      processingProgress: integer,
      processingError: { ...string, nullable: true },
      createdAt: date,
    }),
    AdminLesson: object({
      id: uuid,
      categoryId: uuid,
      title: string,
      description: { ...string, nullable: true },
      sortOrder: integer,
      status,
      createdAt: date,
      updatedAt: date,
      mediaAsset: ref('Media'),
      pendingMediaAsset: { allOf: [ref('Media')], nullable: true },
    }),
    LearningLesson: object({
      id: uuid,
      categoryId: uuid,
      title: string,
      description: { ...string, nullable: true },
      sortOrder: integer,
      mediaAsset: object({ durationSeconds: { ...number, nullable: true } }),
    }),
    Progress: object({
      lessonId: uuid,
      watchedSeconds: number,
      completedAt: { ...date, nullable: true },
      updatedAt: date,
    }),
    LearningLessonDetail: {
      allOf: [
        ref('LearningLesson'),
        object({
          progress: array(
            object({
              watchedSeconds: number,
              completedAt: { ...date, nullable: true },
              updatedAt: date,
            }),
          ),
        }),
      ],
    },
    AccessSelection: object({
      accessMode: { type: 'string', enum: ['ALL', 'SELECTED'] },
      version: integer,
      categoryIds: array(uuid),
      lessonIds: array(uuid),
    }),
    Tokens: object({ accessToken: string, expiresIn: integer, csrfToken: string }),
    Audit: object({
      id: uuid,
      actorId: { ...uuid, nullable: true },
      action: string,
      entityType: string,
      entityId: string,
      sanitizedMetadata: { type: 'object', additionalProperties: true },
      createdAt: date,
    }),
    Settings: object({
      id: { type: 'string', enum: ['system'] },
      platformName: string,
      updatedAt: date,
    }),
    UploadSession: object({ id: uuid, partSize: integer, partCount: integer, expiresAt: date }),
    UploadPart: object({
      partNumber: integer,
      sizeBytes: integer,
      url: { type: 'string', format: 'uri' },
      expiresIn: integer,
    }),
    MediaStatus: {
      allOf: [
        ref('Media'),
        object({
          uploadExpiresAt: date,
          parts: array(object({ partNumber: integer, etag: string, size: integer })),
          uploadedBytes: integer,
          partSize: integer,
        }),
      ],
    },
    Processing: object({ id: uuid, processingStatus: mediaStatus }),
    Playback: object({ url: { type: 'string', format: 'uri' }, expiresIn: integer }),
    Dashboard: object({
      users: integer,
      activeUsers: integer,
      blockedUsers: integer,
      categories: integer,
      lessons: integer,
      publishedLessons: integer,
      processingMedia: integer,
      storageUsageBytes: bytes,
      storageReservedBytes: bytes,
      storageQuotaBytes: bytes,
      recentUsers: array(ref('User')),
      recentMedia: array(ref('Media')),
      recentActivity: array(ref('Audit')),
    }),
    ApiError: object({
      error: object({ code: string, message: { oneOf: [string, array(string)] }, requestId: uuid }),
    }),
  });
  const contracts: Record<string, { data: ApiSchema; paged?: boolean }> = {};
  const add = (ids: string[], data: ApiSchema, paged = false) => {
    for (const id of ids) contracts[id] = { data, paged };
  };
  add(['AuthController_login', 'AuthController_refresh'], ref('Tokens'));
  add(
    [
      'AuthController_me',
      'UsersController_get',
      'UsersController_create',
      'UsersController_update',
      'UsersController_archive',
      'UsersController_status',
      'UsersController_reset',
    ],
    ref('User'),
  );
  add(['UsersController_list'], array(ref('User')), true);
  add(['AuthController_logout'], object({ loggedOut: { type: 'boolean' } }));
  add(
    ['AuthController_changePassword'],
    object({ changed: { type: 'boolean' }, loginRequired: { type: 'boolean' } }),
  );
  add(['PermissionsController_get', 'PermissionsController_replace'], ref('AccessSelection'));
  add(['CategoriesController_list', 'LearningController_categories'], array(ref('Category')), true);
  add(
    [
      'CategoriesController_get',
      'CategoriesController_create',
      'CategoriesController_update',
      'LearningController_category',
    ],
    ref('Category'),
  );
  add(
    ['CategoriesController_archive', 'LessonsController_archive'],
    object({ deleted: { type: 'boolean' } }),
  );
  add(
    ['CategoriesController_reorder', 'LessonsController_reorder'],
    object({ reordered: integer }),
  );
  add(['LessonsController_list'], array(ref('AdminLesson')), true);
  add(
    ['LessonsController_get', 'LessonsController_create', 'LessonsController_update'],
    ref('AdminLesson'),
  );
  add(['LearningController_lessons'], array(ref('LearningLesson')), true);
  add(['LearningController_lesson'], ref('LearningLessonDetail'));
  add(['LearningController_progress'], ref('Progress'));
  add(['MediaController_create'], ref('UploadSession'));
  add(['MediaController_part'], ref('UploadPart'));
  add(['MediaController_status'], ref('MediaStatus'));
  add(['MediaController_complete', 'MediaController_retry'], ref('Processing'));
  add(['MediaController_cancel'], object({ cancelled: { type: 'boolean' } }));
  add(['PlaybackController_issue', 'PlaybackController_preview'], ref('Playback'));
  add(['SystemController_getSettings', 'SystemController_updateSettings'], ref('Settings'));
  add(['SystemController_getDashboard'], ref('Dashboard'));
  add(['SystemController_logs'], array(ref('Audit')), true);
  add(['HealthController_health', 'HealthController_ready'], object({ status: string }));
  for (const path of Object.values(document.paths))
    for (const operation of Object.values(path)) {
      if (!operation || typeof operation !== 'object' || !('operationId' in operation)) continue;
      const contract = contracts[operation.operationId ?? ''];
      if (!contract && !operation.operationId?.startsWith('PlaybackController_'))
        throw new Error(`Missing response contract for ${operation.operationId}`);
      for (const code of [400, 401, 403, 404, 409, 413, 429, 500, 503])
        operation.responses[code] = {
          description: 'Standard API error',
          content: { 'application/json': { schema: ref('ApiError') } },
        };
      for (const code of Object.keys(operation.responses).filter((value) =>
        value.startsWith('2'),
      )) {
        operation.responses[code] = contract
          ? {
              description: 'Success',
              content: {
                'application/json': {
                  schema: object({
                    data: contract.data,
                    meta: contract.paged
                      ? object({ total: integer, page: integer, limit: integer })
                      : { type: 'object', additionalProperties: false },
                  }),
                },
              },
            }
          : {
              description: 'Protected media bytes',
              content: {
                [operation.operationId?.endsWith('_file')
                  ? 'application/vnd.apple.mpegurl'
                  : 'image/jpeg']: { schema: { type: 'string', format: 'binary' } },
                ...(operation.operationId?.endsWith('_file')
                  ? { 'video/mp2t': { schema: { type: 'string', format: 'binary' } } }
                  : {}),
              },
            };
      }
    }
  return document;
}
