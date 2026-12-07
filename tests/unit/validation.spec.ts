import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCategoryDto, UpdateCategoryDto } from '../../src/modules/categories/categories.dto';
import { UpdateUserDto } from '../../src/modules/users/users.dto';
import { UploadDto } from '../../src/modules/media/media.dto';

describe('DTO validation boundaries', () => {
  test('whitespace-only title is invalid', async () =>
    expect(await validate(plainToInstance(CreateCategoryDto, { title: '   ' }))).not.toHaveLength(
      0,
    ));
  test('nullable cover can be removed', async () =>
    expect(await validate(plainToInstance(UpdateCategoryDto, { coverAssetId: null }))).toHaveLength(
      0,
    ));
  test('null title cannot bypass optional PATCH validation', async () =>
    expect(await validate(plainToInstance(UpdateCategoryDto, { title: null }))).not.toHaveLength(
      0,
    ));
  test('null name cannot bypass optional PATCH validation', async () =>
    expect(await validate(plainToInstance(UpdateUserDto, { firstName: null }))).not.toHaveLength(
      0,
    ));
  test('mass assigned role is rejected', async () =>
    expect(
      await validate(plainToInstance(UpdateUserDto, { role: 'ADMIN' }), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).not.toHaveLength(0));
  test('null media kind is rejected', async () =>
    expect(
      await validate(
        plainToInstance(UploadDto, {
          fileName: 'a.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 100,
          kind: null,
        }),
      ),
    ).not.toHaveLength(0));
});
