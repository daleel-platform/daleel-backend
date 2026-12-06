import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import {
  SESSION_DURATIONS,
  type SessionDuration,
} from '../../mentor-availability/scheduling.constants.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateSessionDto {
  @ApiProperty({ description: 'Mentor profile UUID' })
  @IsUUID()
  mentorId!: string;

  @ApiProperty({
    example: '2026-12-10T14:00:00.000Z',
    description: 'Start of a slot returned by GET /mentors/:id/slots',
  })
  @IsISO8601()
  startAt!: string;

  @ApiProperty({ enum: SESSION_DURATIONS, description: 'Minutes' })
  @IsIn(SESSION_DURATIONS)
  durationMinutes!: SessionDuration;

  @ApiProperty({ example: 'System design interview preparation' })
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  topic!: string;

  @ApiPropertyOptional({ description: 'Context for the mentor' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
