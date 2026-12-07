import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, Current, Principal } from '../../common/decorators/auth';
import { AccessDto } from './permissions.dto';
import { PermissionsService } from './permissions.service';

@Admin()
@ApiBearerAuth()
@ApiTags('Permissions')
@Controller('admin/users')
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}
  @Get(':id/access') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissions.get(id);
  }
  @Put(':id/access') replace(
    @Current() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccessDto,
  ) {
    return this.permissions.replace(p.user.id, id, dto);
  }
}
