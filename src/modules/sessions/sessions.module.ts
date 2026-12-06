import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { MailModule } from '../mail/mail.module.js';
import { MentorAvailabilityModule } from '../mentor-availability/mentor-availability.module.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [
    PrismaModule,
    JwtModule.register({}),
    MailModule,
    MentorAvailabilityModule,
  ],
  controllers: [SessionsController],
  providers: [SessionsService, JwtAuthGuard],
})
export class SessionsModule {}
