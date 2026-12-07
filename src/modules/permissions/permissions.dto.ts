import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { AccessMode } from '../../generated/prisma/client';

export class AccessDto {
  @ApiProperty({ enum: AccessMode }) @IsEnum(AccessMode) accessMode!: AccessMode;
  @ApiProperty({ description: 'Current accessVersion; stale updates return 409' })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  version!: number;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(10000)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  categoryIds!: string[];
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(10000)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  lessonIds!: string[];
}
