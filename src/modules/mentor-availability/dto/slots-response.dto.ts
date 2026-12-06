import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

export class SlotResponseDto {
  @ApiProperty()
  @Expose()
  startAt!: Date;

  @ApiProperty()
  @Expose()
  endAt!: Date;
}

export class SlotsResponseDto {
  @ApiProperty({ description: 'Session length in minutes' })
  @Expose()
  duration!: number;

  @ApiProperty({
    description: "Mentor's availability timezone",
    example: 'Africa/Cairo',
  })
  @Expose()
  timezone!: string;

  @ApiProperty({
    type: [SlotResponseDto],
    description: 'Bookable slots, earliest first',
  })
  @Expose()
  @Type(() => SlotResponseDto)
  slots!: SlotResponseDto[];
}
