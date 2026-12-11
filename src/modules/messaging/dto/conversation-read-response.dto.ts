import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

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
