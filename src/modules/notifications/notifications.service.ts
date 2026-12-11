import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { NotificationType, Prisma, type Notification } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { NotificationQueryDto } from './dto/notification-query.dto.js';
import {
  NotificationResponseDto,
  NotificationPageDto,
  NotificationUnreadCountDto,
  NotificationReadDto,
  NotificationsReadAllDto,
} from './dto/notification-response.dto.js';

export interface CreateNotification {
  readonly userId: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly body: string;
  readonly link?: string;
  readonly metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async notify(input: CreateNotification): Promise<NotificationResponseDto> {
    if (
      !input.title.trim() ||
      !input.body.trim() ||
      input.title.length > 200 ||
      input.body.length > 2000
    ) {
      throw new BadRequestException(
        'Notification title and body are required (maximum 200 and 2000 characters)',
      );
    }
    if (input.link !== undefined) {
      // Reject encoded separators and controls too, before any router decoding.
      let decoded: string;
      try {
        decoded = decodeURIComponent(input.link);
      } catch {
        throw new BadRequestException('Invalid notification link');
      }
      if (
        !decoded.startsWith('/') ||
        decoded.startsWith('//') ||
        /[\\\s]/.test(decoded) ||
        decoded
          .split('')
          .some(
            (character) =>
              character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          ) ||
        input.link.length > 2048
      ) {
        throw new BadRequestException(
          'Notification link must be an internal frontend route',
        );
      }
    }
    const saved = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
        metadata: input.metadata,
      },
    });
    const response = this.serialize(saved);
    this.emit(input.userId, 'notificationCreated', response);
    return response;
  }

  async list(
    userId: string,
    query: NotificationQueryDto,
  ): Promise<NotificationPageDto> {
    let boundary: Prisma.NotificationWhereInput = {};
    if (query.cursor) {
      const cursor = await this.prisma.notification.findFirst({
        where: { id: query.cursor, userId },
        select: { id: true, createdAt: true },
      });
      if (!cursor) throw new BadRequestException('Invalid notification cursor');
      boundary = {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      };
    }
    const rows = await this.prisma.notification.findMany({
      where: { userId, ...boundary },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit).map((row) => this.serialize(row));
    return { items, hasMore, nextCursor: hasMore ? items.at(-1)!.id : null };
  }

  async unreadCount(userId: string): Promise<NotificationUnreadCountDto> {
    return {
      unreadCount: await this.prisma.notification.count({
        where: { userId, readAt: null },
      }),
    };
  }

  async read(userId: string, id: string): Promise<NotificationReadDto> {
    // COALESCE under the row lock preserves the first read time under concurrent requests.
    const [row] = await this.prisma.$queryRaw<{ readAt: Date }[]>(Prisma.sql`
      UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      WHERE id = ${id} AND user_id = ${userId} RETURNING read_at AS "readAt"
    `);
    if (!row) throw new NotFoundException('Notification not found');
    const response = { notificationId: id, readAt: row.readAt };
    this.emit(userId, 'notificationRead', response);
    return response;
  }

  async readAll(userId: string): Promise<NotificationsReadAllDto> {
    // One statement defines the operation's snapshot: later inserts stay unread.
    const utcReadAt = Prisma.sql`(statement_timestamp() AT TIME ZONE 'UTC')::timestamp(3)`;
    const [result] = await this.prisma.$queryRaw<{ readAt: Date }[]>(Prisma.sql`
      WITH updated AS (
        UPDATE notifications SET read_at = ${utcReadAt}
        WHERE user_id = ${userId} AND read_at IS NULL RETURNING id
      ) SELECT ${utcReadAt} AS "readAt"
    `);
    this.emit(userId, 'notificationsReadAll', result);
    return result;
  }

  private emit(userId: string, event: string, payload: unknown): void {
    try {
      this.realtime.emitToUsers([userId], event, payload);
    } catch {
      this.logger.warn({
        message:
          'Notification live delivery failed; persisted state is available through REST',
        event,
      });
    }
  }

  private serialize(row: Notification): NotificationResponseDto {
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      link: row.link,
      metadata: row.metadata,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  }
}
