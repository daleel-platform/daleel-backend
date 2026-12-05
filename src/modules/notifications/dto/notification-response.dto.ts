import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { NotificationType, Prisma } from '@prisma/client';

export class NotificationResponseDto {
  @Expose() @ApiProperty({ format: 'uuid' }) id!: string;
  @Expose() @ApiProperty({ enum: NotificationType }) type!: NotificationType;
  @Expose() @ApiProperty() title!: string;
  @Expose() @ApiProperty() body!: string;
  @Expose() @ApiPropertyOptional({ type: String, nullable: true }) link!:
    string | null;
  @Expose()
  @ApiPropertyOptional({ type: Object, nullable: true })
  metadata!: Prisma.JsonValue;
  @Expose()
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: Date | null;
  @Expose()
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class NotificationPageDto {
  @Expose()
  @Type(() => NotificationResponseDto)
  @ApiProperty({ type: [NotificationResponseDto] })
  items!: NotificationResponseDto[];
  @Expose() @ApiProperty({ type: String, nullable: true }) nextCursor!:
    string | null;
  @Expose() @ApiProperty() hasMore!: boolean;
}

export class NotificationUnreadCountDto {
  @Expose() @ApiProperty({ minimum: 0 }) unreadCount!: number;
}

export class NotificationsReadAllDto {
  @Expose() @ApiProperty({ type: String, format: 'date-time' }) readAt!: Date;
}

export class NotificationReadDto extends NotificationsReadAllDto {
  @Expose() @ApiProperty({ format: 'uuid' }) notificationId!: string;
}
