import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

export class AvailabilityWindowResponseDto {
  @ApiProperty({ description: '0 = Sunday … 6 = Saturday' })
  @Expose()
  dayOfWeek!: number;

  @ApiProperty({ example: '09:00' })
  @Expose()
  startTime!: string;

  @ApiProperty({ example: '17:00' })
  @Expose()
  endTime!: string;
}

export class AvailabilityResponseDto {
  @ApiProperty({ example: 'Africa/Cairo' })
  @Expose()
  timezone!: string;

  @ApiProperty({ type: [AvailabilityWindowResponseDto] })
  @Expose()
  @Type(() => AvailabilityWindowResponseDto)
  windows!: AvailabilityWindowResponseDto[];
}
