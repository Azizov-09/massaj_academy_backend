import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, Current, Principal } from '../../common/decorators/auth';
import { PageQuery } from '../../common/http.dto';
import { CreateUserDto, ResetPasswordDto, StatusDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

@Admin()
@ApiBearerAuth()
@ApiTags('Admin users')
@Controller('admin/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get() list(@Query() q: PageQuery) {
    return this.users.list(q);
  }
  @Post() create(@Current() p: Principal, @Body() dto: CreateUserDto) {
    return this.users.create(p.user.id, dto);
  }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(id);
  }
  @Patch(':id') update(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(p.user.id, id, dto);
  }
  @Delete(':id') archive(@Current() p: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.archive(p.user.id, id);
  }
  @Patch(':id/status') status(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
  ) {
    return this.users.status(p.user.id, id, dto.status);
  }
  @Patch(':id/password') reset(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.users.reset(p.user.id, id, dto.password);
  }
}
