import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Admin, Current, Principal, Public } from '../../common/decorators/auth';
import { PlaybackService } from './playback.service';

@ApiTags('Playback')
@Controller()
export class PlaybackController {
  constructor(private readonly playback: PlaybackService) {}
  @Post('learning/lessons/:id/playback')
  @HttpCode(200)
  @ApiBearerAuth()
  issue(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.issue(p, id);
  }
  @Admin()
  @Post('admin/lessons/:id/playback')
  @HttpCode(200)
  @ApiBearerAuth()
  preview(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.issue(p, id, true);
  }
  @Public()
  @Get('playback/:id/:file')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @ApiQuery({ name: 'token', required: true })
  file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('file') file: string,
    @Query('token') token?: string,
  ) {
    return this.playback.file(id, file, token ?? '');
  }
  @Get('learning/lessons/:id/thumbnail')
  @ApiBearerAuth()
  @Header('Cache-Control', 'private, no-store')
  thumbnail(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.thumbnail(p, id);
  }
  @Get('learning/categories/:id/cover')
  @ApiBearerAuth()
  @Header('Cache-Control', 'private, no-store')
  cover(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.cover(p, id);
  }
  @Admin()
  @Get('admin/categories/:id/cover')
  @ApiBearerAuth()
  @Header('Cache-Control', 'private, no-store')
  previewCover(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.cover(p, id, true);
  }
  @Admin()
  @Get('admin/lessons/:id/thumbnail')
  @ApiBearerAuth()
  @Header('Cache-Control', 'private, no-store')
  previewThumbnail(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.playback.thumbnail(p, id, true);
  }
}
