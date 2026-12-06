import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { MentorAvailabilityController } from './mentor-availability.controller.js';
import { MentorAvailabilityService } from './mentor-availability.service.js';

@Module({
  imports: [PrismaModule, JwtModule.register({})],
  controllers: [MentorAvailabilityController],
  providers: [MentorAvailabilityService, JwtAuthGuard],
  exports: [MentorAvailabilityService],
})
export class MentorAvailabilityModule {}
