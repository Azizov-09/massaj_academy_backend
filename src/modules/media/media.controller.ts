import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, Current, Principal } from '../../common/decorators/auth';
import { MediaService } from './media.service';
import { PartDto, UploadDto } from './media.dto';

@Admin()
@ApiBearerAuth()
@ApiTags('Media')
@Controller('admin/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}
  @Post('uploads') create(@Current() p: Principal, @Body() dto: UploadDto) {
    return this.media.create(p.user.id, dto);
  }
  @Post('uploads/:id/parts') @HttpCode(200) part(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PartDto,
  ) {
    return this.media.part(p.user.id, id, dto.partNumber);
  }
  @Post('uploads/:id/complete') @HttpCode(200) complete(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.complete(p.user.id, id);
  }
  @Delete('uploads/:id') cancel(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.cancel(p.user.id, id);
  }
  @Get(':id/status') status(@Param('id', ParseUUIDPipe) id: string) {
    return this.media.status(id);
  }
  @Post(':id/retry') @HttpCode(200) retry(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.retry(p.user.id, id);
  }
}
