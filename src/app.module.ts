import { MentorsModule } from './modules/mentors/mentors.module.js';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AppConfigModule } from './config/index.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { MeetingsModule } from './modules/meetings/meetings.module.js';
import { MentorAvailabilityModule } from './modules/mentor-availability/mentor-availability.module.js';
import { MessagingModule } from './modules/messaging/messaging.module.js';
import { SessionsModule } from './modules/sessions/sessions.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRoot({
      pinoHttp: {
        transport:
          process.env.NODE_ENV !== 'production'
            ? {
                target: 'pino-pretty',
                options: {
                  colorize: true,
                  singleLine: true,
                },
              }
            : undefined,
      },
    }),
    PrismaModule,
    UsersModule,
    AuthModule,
    MentorsModule,
    MessagingModule,
    MeetingsModule,
    MentorAvailabilityModule,
    SessionsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
