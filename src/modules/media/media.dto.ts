import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { MediaKind } from '../../generated/prisma/client';

export class UploadDto {
  @ApiProperty() @IsString() @Length(1, 255) fileName!: string;
  @ApiProperty({
    enum: [
      'video/mp4',
      'video/quicktime',
      'video/webm',
      'video/x-matroska',
      'image/jpeg',
      'image/png',
      'image/webp',
    ],
  })
  @IsString()
  @Length(1, 100)
  mimeType!: string;
  @ApiProperty({ description: 'Exact file size in bytes' })
  @IsInt()
  @Min(1)
  @Max(100_000_000_000)
  sizeBytes!: number;
  @ApiPropertyOptional({ enum: MediaKind, default: 'VIDEO' })
  @ValidateIf((_o, value) => value !== undefined)
  @IsEnum(MediaKind)
  kind: MediaKind = 'VIDEO';
}
export class PartDto {
  @ApiProperty() @IsInt() @Min(1) @Max(10000) partNumber!: number;
}
