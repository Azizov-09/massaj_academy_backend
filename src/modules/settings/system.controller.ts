import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Transform } from 'class-transformer';
import { Admin, Current, Principal } from '../../common/decorators/auth';
import { PageQuery } from '../../common/http.dto';
import { AuditService } from '../audit/audit.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { SettingsService } from './settings.service';

export class SettingsDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  platformName!: string;
}
@Admin()
@ApiBearerAuth()
@ApiTags('Admin system')
@Controller('admin')
export class SystemController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}
  @Get('dashboard') getDashboard() {
    return this.dashboard.get();
  }
  @Get('settings') getSettings() {
    return this.settings.get();
  }
  @Patch('settings') updateSettings(@Current() p: Principal, @Body() dto: SettingsDto) {
    return this.settings.update(p.user.id, dto.platformName);
  }
  @Get('audit-logs') logs(@Query() q: PageQuery) {
    return this.audit.list(q);
  }
}
