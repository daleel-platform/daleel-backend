import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MeetingStatus } from '@prisma/client';
import { Expose, Type } from 'class-transformer';

export class MeetingParticipantResponseDto {
  @ApiProperty({ description: 'Participant user UUID' })
  @Expose()
  id!: string;

  @ApiProperty({ description: 'Participant display name' })
  @Expose()
  name!: string;

  @ApiPropertyOptional({
    description: 'Participant avatar URL',
    nullable: true,
  })
  @Expose()
  avatarUrl!: string | null;
}

export class MeetingResponseDto {
  @ApiProperty({ description: 'Meeting unique identifier' })
  @Expose()
  id!: string;

  @ApiProperty({ description: 'Unique LiveKit room name' })
  @Expose()
  roomName!: string;

  @ApiProperty({ description: 'Participant 1 user UUID' })
  @Expose()
  participant1Id!: string;

  @ApiProperty({ description: 'Participant 2 user UUID' })
  @Expose()
  participant2Id!: string;

  @ApiProperty({
    description: 'Participant 1 summary',
    type: () => MeetingParticipantResponseDto,
  })
  @Expose()
  @Type(() => MeetingParticipantResponseDto)
  participant1!: MeetingParticipantResponseDto;

  @ApiProperty({
    description: 'Participant 2 summary',
    type: () => MeetingParticipantResponseDto,
  })
  @Expose()
  @Type(() => MeetingParticipantResponseDto)
  participant2!: MeetingParticipantResponseDto;

  @ApiProperty({
    description: 'Current meeting status',
    enum: MeetingStatus,
  })
  @Expose()
  status!: MeetingStatus;

  @ApiPropertyOptional({
    description: 'Scheduled start timestamp',
    nullable: true,
  })
  @Expose()
  scheduledStartAt!: Date | null;

  @ApiPropertyOptional({
    description: 'Scheduled end timestamp',
    nullable: true,
  })
  @Expose()
  scheduledEndAt!: Date | null;

  @ApiPropertyOptional({
    description: 'Timestamp when the room first started',
    nullable: true,
  })
  @Expose()
  startedAt!: Date | null;

  @ApiPropertyOptional({
    description: 'Timestamp when the room last finished',
    nullable: true,
  })
  @Expose()
  endedAt!: Date | null;

  @ApiProperty({ description: 'Meeting creation timestamp' })
  @Expose()
  createdAt!: Date;

  @ApiProperty({ description: 'Meeting last update timestamp' })
  @Expose()
  updatedAt!: Date;
}
