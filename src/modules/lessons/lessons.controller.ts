import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, Current, Principal } from '../../common/decorators/auth';
import { PageQuery, ReorderDto } from '../../common/http.dto';
import { CreateLessonDto, UpdateLessonDto } from './lessons.dto';
import { LessonsService } from './lessons.service';

@Admin()
@ApiBearerAuth()
@ApiTags('Admin lessons')
@Controller('admin')
export class LessonsController {
  constructor(private readonly lessons: LessonsService) {}
  @Get('categories/:id/lessons') list(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PageQuery,
  ) {
    return this.lessons.list(id, q);
  }
  @Post('categories/:id/lessons') create(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateLessonDto,
  ) {
    return this.lessons.create(p.user.id, id, dto);
  }
  @Put('categories/:id/lessons/reorder') reorder(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReorderDto,
  ) {
    return this.lessons.reorder(p.user.id, id, dto.ids);
  }
  @Get('lessons/:id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.lessons.get(id);
  }
  @Patch('lessons/:id') update(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLessonDto,
  ) {
    return this.lessons.update(p.user.id, id, dto);
  }
  @Delete('lessons/:id') archive(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.lessons.archive(p.user.id, id);
  }
}
