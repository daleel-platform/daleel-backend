import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class MeetingWebhookResponseDto {
  @ApiProperty({ description: 'Whether the webhook event was acknowledged' })
  @Expose()
  received!: boolean;
}
