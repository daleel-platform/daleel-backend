import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsOptional, IsUUID } from 'class-validator';

export class MarkConversationReadDto {
  @ApiPropertyOptional({
    description:
      'Latest displayed message; bounds the read position to avoid marking unseen arrivals as read',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  lastMessageId?: string;
}

export class ConversationReadResponseDto {
  @ApiProperty()
  @Expose()
  conversationId!: string;

  @ApiProperty()
  @Expose()
  readAt!: Date;
}

export class UnreadCountResponseDto {
  @ApiProperty({ minimum: 0 })
  @Expose()
  totalUnread!: number;
}
