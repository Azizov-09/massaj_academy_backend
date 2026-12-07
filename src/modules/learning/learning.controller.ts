import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Current, Principal } from '../../common/decorators/auth';
import { PageQuery } from '../../common/http.dto';
import { ProgressDto } from './learning.dto';
import { LearningService } from './learning.service';

@ApiBearerAuth()
@ApiTags('Learning')
@Controller('learning')
export class LearningController {
  constructor(private readonly learning: LearningService) {}
  @Get('categories') categories(@Current() p: Principal, @Query() q: PageQuery) {
    return this.learning.categories(p.user, q);
  }
  @Get('categories/:id') category(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.learning.category(p.user, id);
  }
  @Get('categories/:id/lessons') lessons(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PageQuery,
  ) {
    return this.learning.lessons(p.user, id, q);
  }
  @Get('lessons/:id') lesson(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.learning.lesson(p.user, id);
  }
  @Put('lessons/:id/progress') progress(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProgressDto,
  ) {
    return this.learning.progress(p.user, id, dto.watchedSeconds);
  }
}
