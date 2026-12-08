import { ApiProperty, ApiPropertyOptional, PartialType, PickType } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';
import { UserStatus, AccessMode } from '../../generated/prisma/client';
import { PageQuery } from '../../common/http.dto';
import { Transform } from 'class-transformer';

export class CreateUserDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  firstName!: string;
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  lastName!: string;
  @ApiProperty() @IsString() @Length(9, 30) phone!: string;
  @ApiProperty({ format: 'password', minLength: 12 })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;
}
export class UpdateUserDto extends PartialType(
  PickType(CreateUserDto, ['firstName', 'lastName', 'phone'] as const),
  { skipNullProperties: false },
) {}
export class StatusDto {
  @ApiProperty({ enum: UserStatus }) @IsEnum(UserStatus) status!: UserStatus;
}
export class ResetPasswordDto extends PickType(CreateUserDto, ['password'] as const) {}
export class UserQuery extends PageQuery {
  @ApiPropertyOptional({ enum: UserStatus }) @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
  @ApiPropertyOptional({ enum: AccessMode })
  @IsOptional()
  @IsEnum(AccessMode)
  accessMode?: AccessMode;
}
