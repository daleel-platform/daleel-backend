import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { PaginatedResponseDto } from '../../../common/pagination/paginated-response.dto.js';

export class ReviewAuthorDto {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty()
  @Expose()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  @Expose()
  avatarUrl!: string | null;
}

export class ReviewResponseDto {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @Expose()
  rating!: number;

  @ApiProperty({ type: String, nullable: true })
  @Expose()
  comment!: string | null;

  @ApiProperty()
  @Expose()
  mentorProfileId!: string;

  @ApiProperty()
  @Expose()
  createdAt!: Date;

  @ApiProperty()
  @Expose()
  updatedAt!: Date;

  @ApiProperty({ type: ReviewAuthorDto })
  @Expose()
  @Type(() => ReviewAuthorDto)
  reviewer!: ReviewAuthorDto;
}

export class PaginatedReviewResponseDto extends PaginatedResponseDto(
  ReviewResponseDto,
) {}
