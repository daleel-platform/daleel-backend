import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { LiveKitService } from './livekit.service.js';
import { MeetingsController } from './meetings.controller.js';
import { MeetingsService } from './meetings.service.js';

@Module({
  imports: [PrismaModule, JwtModule.register({})],
  controllers: [MeetingsController],
  providers: [LiveKitService, MeetingsService, JwtAuthGuard],
  exports: [MeetingsService, LiveKitService],
})
export class MeetingsModule {}
