import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class FavoriteMentorStatusDto {
  @Expose()
  @ApiProperty({ description: 'Mentor profile ID' })
  mentorId: string;

  @Expose()
  @ApiProperty({
    description: 'Whether the mentor is now in the current user favorites',
  })
  isFavorited: boolean;
}

export class FavoriteMentorIdsResponseDto {
  @Expose()
  @ApiProperty({
    type: [String],
    description: 'IDs of active mentors favorited by the current user',
  })
  mentorIds: string[];
}
