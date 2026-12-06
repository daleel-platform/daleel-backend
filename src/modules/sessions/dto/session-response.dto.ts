import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SessionStatus } from '@prisma/client';
import { Expose, Type } from 'class-transformer';

export class SessionMenteeResponseDto {
  @ApiProperty({ description: 'User UUID' })
  @Expose()
  id!: string;

  @ApiProperty()
  @Expose()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @Expose()
  avatarUrl!: string | null;
}

export class SessionMentorResponseDto {
  @ApiProperty({ description: 'Mentor profile UUID' })
  @Expose()
  id!: string;

  @ApiProperty({ description: "Mentor's user UUID" })
  @Expose()
  userId!: string;

  @ApiProperty()
  @Expose()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @Expose()
  avatarUrl!: string | null;

  @ApiProperty()
  @Expose()
  headline!: string;
}

export class SessionResponseDto {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty({ enum: SessionStatus })
  @Expose()
  status!: SessionStatus;

  @ApiProperty()
  @Expose()
  startAt!: Date;

  @ApiProperty()
  @Expose()
  endAt!: Date;

  @ApiProperty({ description: 'Minutes' })
  @Expose()
  durationMinutes!: number;

  @ApiProperty()
  @Expose()
  topic!: string;

  @ApiPropertyOptional({ nullable: true })
  @Expose()
  notes!: string | null;

  @ApiProperty({ type: () => SessionMentorResponseDto })
  @Expose()
  @Type(() => SessionMentorResponseDto)
  mentor!: SessionMentorResponseDto;

  @ApiProperty({ type: () => SessionMenteeResponseDto })
  @Expose()
  @Type(() => SessionMenteeResponseDto)
  mentee!: SessionMenteeResponseDto;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Meeting to join, once confirmed',
  })
  @Expose()
  meetingId!: string | null;

  @ApiProperty({
    description:
      'Last moment the session can be cancelled, confirmed or declined. Pending requests expire at this time.',
  })
  @Expose()
  cancellableUntil!: Date;

  @ApiPropertyOptional({ nullable: true })
  @Expose()
  cancelledById!: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Expose()
  cancelledAt!: Date | null;

  @ApiProperty()
  @Expose()
  createdAt!: Date;
}
