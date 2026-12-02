import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { MeetingResponseDto } from './meeting-response.dto.js';

export class JoinMeetingResponseDto {
  @ApiProperty({ description: 'Signed LiveKit access token JWT' })
  @Expose()
  token!: string;

  @ApiProperty({ description: 'LiveKit WebSocket server URL' })
  @Expose()
  livekitUrl!: string;

  @ApiProperty({ description: 'LiveKit room name' })
  @Expose()
  roomName!: string;

  @ApiProperty({
    description: 'Meeting details',
    type: () => MeetingResponseDto,
  })
  @Expose()
  @Type(() => MeetingResponseDto)
  meeting!: MeetingResponseDto;
}
