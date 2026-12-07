import { Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';
import { PermissionsController } from './permissions/permissions.controller';
import { PermissionsService } from './permissions/permissions.service';
import { CategoriesController } from './categories/categories.controller';
import { CategoriesService } from './categories/categories.service';
import { LessonsController } from './lessons/lessons.controller';
import { LessonsService } from './lessons/lessons.service';
import { MediaController } from './media/media.controller';
import { MediaService } from './media/media.service';
import { PlaybackController } from './media/playback.controller';
import { PlaybackService } from './media/playback.service';
import { LearningController } from './learning/learning.controller';
import { LearningService } from './learning/learning.service';
import { SystemController } from './settings/system.controller';
import { SettingsService } from './settings/settings.service';
import { DashboardService } from './dashboard/dashboard.service';
import { AuditService } from './audit/audit.service';
import { HealthController } from './health/health.controller';

@Module({ controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
@Module({ controllers: [UsersController], providers: [UsersService] })
export class UsersModule {}
@Module({ controllers: [PermissionsController], providers: [PermissionsService] })
export class PermissionsModule {}
@Module({ controllers: [CategoriesController], providers: [CategoriesService] })
export class CategoriesModule {}
@Module({ controllers: [LessonsController], providers: [LessonsService] })
export class LessonsModule {}
@Module({
  controllers: [MediaController, PlaybackController],
  providers: [MediaService, PlaybackService],
})
export class MediaModule {}
@Module({ controllers: [LearningController], providers: [LearningService] })
export class LearningModule {}
@Module({
  controllers: [SystemController],
  providers: [SettingsService, DashboardService, AuditService],
})
export class SystemModule {}
@Module({ controllers: [HealthController] })
export class HealthModule {}
