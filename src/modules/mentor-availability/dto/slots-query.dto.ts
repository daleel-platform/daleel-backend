import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsISO8601, IsOptional } from 'class-validator';
import {
  SESSION_DURATIONS,
  type SessionDuration,
} from '../scheduling.constants.js';

export class SlotsQueryDto {
  @ApiProperty({
    enum: SESSION_DURATIONS,
    description: 'Session length in minutes',
  })
  @Type(() => Number)
  @IsIn(SESSION_DURATIONS)
  duration!: SessionDuration;

  @ApiPropertyOptional({
    description: 'Range start (ISO 8601). Defaults to now.',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    description:
      'Range end (ISO 8601). Defaults to 14 days after `from`; at most 31 days after it.',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;
}
