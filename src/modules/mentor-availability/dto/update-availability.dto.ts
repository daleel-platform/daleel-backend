import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const TIME_PATTERN = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export class AvailabilityWindowDto {
  @ApiProperty({
    minimum: 0,
    maximum: 6,
    description: '0 = Sunday … 6 = Saturday',
  })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @ApiProperty({ example: '09:00', description: 'Local start time (HH:mm)' })
  @Matches(TIME_PATTERN, { message: 'startTime must be in HH:mm format' })
  startTime!: string;

  @ApiProperty({
    example: '17:00',
    description: 'Local end time (HH:mm, up to 24:00)',
  })
  @Matches(TIME_PATTERN, { message: 'endTime must be in HH:mm format' })
  endTime!: string;
}

export class UpdateAvailabilityDto {
  @ApiProperty({
    example: 'Africa/Cairo',
    description: 'IANA timezone of the windows',
  })
  @IsString()
  @IsNotEmpty()
  timezone!: string;

  @ApiProperty({
    type: [AvailabilityWindowDto],
    description: 'Replaces all existing windows',
  })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AvailabilityWindowDto)
  windows!: AvailabilityWindowDto[];
}
