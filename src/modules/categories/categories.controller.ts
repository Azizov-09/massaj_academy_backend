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
import { CreateCategoryDto, UpdateCategoryDto } from './categories.dto';
import { CategoriesService } from './categories.service';

@Admin()
@ApiBearerAuth()
@ApiTags('Admin categories')
@Controller('admin/categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}
  @Get() list(@Query() q: PageQuery) {
    return this.categories.list(q);
  }
  @Post() create(@Current() p: Principal, @Body() dto: CreateCategoryDto) {
    return this.categories.create(p.user.id, dto);
  }
  @Put('reorder') reorder(@Current() p: Principal, @Body() dto: ReorderDto) {
    return this.categories.reorder(p.user.id, dto.ids);
  }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.categories.get(id);
  }
  @Patch(':id') update(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categories.update(p.user.id, id, dto);
  }
  @Delete(':id') archive(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.categories.archive(p.user.id, id);
  }
}
