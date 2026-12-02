import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsNotEmpty, IsOptional, IsUUID } from 'class-validator';

export class CreateMeetingDto {
  @ApiProperty({
    description: 'UUID of the other meeting participant',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsUUID()
  @IsNotEmpty()
  participantId!: string;

  @ApiPropertyOptional({
    description: 'Scheduled meeting start timestamp (ISO 8601)',
    example: '2026-12-02T19:00:00.000Z',
    nullable: true,
  })
  @IsOptional()
  @IsISO8601()
  scheduledStartAt?: string | null;

  @ApiPropertyOptional({
    description: 'Scheduled meeting end timestamp (ISO 8601)',
    example: '2026-12-02T20:00:00.000Z',
    nullable: true,
  })
  @IsOptional()
  @IsISO8601()
  scheduledEndAt?: string | null;
}
