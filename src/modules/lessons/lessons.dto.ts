import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PublicationStatus } from '../../generated/prisma/client';
import { Transform } from 'class-transformer';

export class CreateLessonDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @ApiProperty() @IsUUID('4') mediaAssetId!: string;
  @ApiPropertyOptional({ enum: PublicationStatus })
  @ValidateIf((_o, value) => value !== undefined)
  @IsEnum(PublicationStatus)
  status?: PublicationStatus;
  @ApiPropertyOptional()
  @ValidateIf((_o, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  sortOrder?: number;
}
export class UpdateLessonDto extends PartialType(CreateLessonDto, { skipNullProperties: false }) {
  @ApiPropertyOptional()
  @ValidateIf((_o, value) => value !== undefined)
  @IsUUID('4')
  categoryId?: string;
}
