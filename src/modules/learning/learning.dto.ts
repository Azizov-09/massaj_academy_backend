import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Min } from 'class-validator';

export class ProgressDto {
  @ApiProperty({ minimum: 0 })
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  watchedSeconds!: number;
}
