import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Serialize } from '../../common/index.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';
import { ReviewsService } from './reviews.service.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import {
  ReviewResponseDto,
  PaginatedReviewResponseDto,
} from './dto/review-response.dto.js';

@ApiTags('Reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('mentors/:mentorId/reviews')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(ReviewResponseDto)
  @ApiOperation({ summary: 'Create a review for a mentor' })
  @ApiResponse({ status: 201, type: ReviewResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid review data or self-review',
  })
  @ApiResponse({
    status: 401,
    description: 'Authentication required',
  })
  @ApiResponse({
    status: 404,
    description: 'Mentor profile or reviewer not found',
  })
  @ApiResponse({
    status: 409,
    description: 'You have already reviewed this mentor',
  })
  create(
    @CurrentUser() userId: string,
    @Param('mentorId', new ParseUUIDPipe()) mentorId: string,
    @Body() dto: CreateReviewDto,
  ): Promise<ReviewResponseDto> {
    return this.reviews.create(userId, mentorId, dto);
  }

  @Get('mentors/:mentorId/reviews')
  @Serialize(PaginatedReviewResponseDto)
  @ApiOperation({
    summary: 'Get mentor reviews with pagination',
  })
  @ApiResponse({
    status: 200,
    type: PaginatedReviewResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid UUID or pagination parameters',
  })
  @ApiResponse({
    status: 404,
    description: 'Mentor profile not found',
  })
  findAll(
    @Param('mentorId', new ParseUUIDPipe()) mentorId: string,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedReviewResponseDto> {
    return this.reviews.findAll(mentorId, query);
  }

  @Get('mentors/:mentorId/reviews/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(ReviewResponseDto)
  @ApiOperation({ summary: 'Get your own review for a mentor' })
  @ApiResponse({
    status: 200,
    description: 'Own review or null if no review exists',
    schema: {
      nullable: true,
      allOf: [{ $ref: '#/components/schemas/ReviewResponseDto' }],
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Authentication required',
  })
  findOwnReview(
    @CurrentUser() userId: string,
    @Param('mentorId', new ParseUUIDPipe()) mentorId: string,
  ): Promise<ReviewResponseDto | null> {
    return this.reviews.findOwnReview(userId, mentorId);
  }

  @Patch('reviews/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(ReviewResponseDto)
  @ApiOperation({ summary: 'Update your own review' })
  @ApiResponse({ status: 200, type: ReviewResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid review data or UUID',
  })
  @ApiResponse({
    status: 401,
    description: 'Authentication required',
  })
  @ApiResponse({
    status: 404,
    description: 'Review not found',
  })
  update(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateReviewDto,
  ): Promise<ReviewResponseDto> {
    return this.reviews.update(userId, id, dto);
  }

  @Delete('reviews/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete your own review' })
  @ApiResponse({
    status: 204,
    description: 'Review deleted successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid UUID',
  })
  @ApiResponse({
    status: 401,
    description: 'Authentication required',
  })
  @ApiResponse({
    status: 404,
    description: 'Review not found',
  })
  remove(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    return this.reviews.remove(userId, id);
  }
}
