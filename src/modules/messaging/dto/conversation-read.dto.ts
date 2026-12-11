import { ApiPropertyOptional } from '@nestjs/swagger';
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
