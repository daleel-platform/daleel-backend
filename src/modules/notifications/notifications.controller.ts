import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Serialize } from '../../common/index.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationQueryDto } from './dto/notification-query.dto.js';
import {
  NotificationPageDto,
  NotificationUnreadCountDto,
  NotificationReadDto,
  NotificationsReadAllDto,
} from './dto/notification-response.dto.js';

@ApiTags('Notifications')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Authentication required' })
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Serialize(NotificationPageDto)
  @ApiOperation({ summary: 'List your notifications, newest first' })
  @ApiResponse({ status: 200, type: NotificationPageDto })
  @ApiResponse({ status: 400, description: 'Invalid cursor or limit' })
  list(
    @CurrentUser() userId: string,
    @Query() query: NotificationQueryDto,
  ): Promise<NotificationPageDto> {
    return this.notifications.list(userId, query);
  }

  @Get('unread-count')
  @Serialize(NotificationUnreadCountDto)
  @ApiOperation({ summary: 'Count your unread notifications' })
  @ApiResponse({ status: 200, type: NotificationUnreadCountDto })
  unreadCount(
    @CurrentUser() userId: string,
  ): Promise<NotificationUnreadCountDto> {
    return this.notifications.unreadCount(userId);
  }

  @Patch('read-all')
  @Serialize(NotificationsReadAllDto)
  @ApiOperation({ summary: 'Mark your existing unread notifications as read' })
  @ApiResponse({ status: 200, type: NotificationsReadAllDto })
  readAll(@CurrentUser() userId: string): Promise<NotificationsReadAllDto> {
    return this.notifications.readAll(userId);
  }

  @Patch(':id/read')
  @Serialize(NotificationReadDto)
  @ApiOperation({ summary: 'Mark one of your notifications as read' })
  @ApiResponse({ status: 200, type: NotificationReadDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  @ApiResponse({ status: 400, description: 'Invalid notification ID' })
  read(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<NotificationReadDto> {
    return this.notifications.read(userId, id);
  }
}
