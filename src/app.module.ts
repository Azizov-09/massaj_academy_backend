import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { InfrastructureModule } from './infrastructure/infrastructure.module';
import { AuthGuard } from './common/guards/auth.guard';
import { RateGuard } from './common/guards/rate.guard';
import {
  AuthModule,
  UsersModule,
  PermissionsModule,
  CategoriesModule,
  LessonsModule,
  MediaModule,
  LearningModule,
  SystemModule,
  HealthModule,
} from './modules/domain.modules';

@Module({
  imports: [
    InfrastructureModule,
    AuthModule,
    UsersModule,
    PermissionsModule,
    CategoriesModule,
    LessonsModule,
    MediaModule,
    LearningModule,
    SystemModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: RateGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
