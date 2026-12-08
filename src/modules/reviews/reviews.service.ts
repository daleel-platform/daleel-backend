import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { ReviewResponseDto } from './dto/review-response.dto.js';
import { UsersService } from '../users/users.service.js';

const REVIEW_PUBLIC_INCLUDE = {
  reviewer: {
    select: {
      id: true,
      name: true,
      avatarUrl: true,
    },
  },
} satisfies Prisma.ReviewInclude;

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async create(
    reviewerId: string,
    mentorProfileId: string,
    dto: CreateReviewDto,
  ): Promise<ReviewResponseDto> {
    await this.users.findById(reviewerId);
    const mentor = await this.prisma.mentorProfile.findUnique({
      where: {
        id: mentorProfileId,
        isActive: true,
      },
      select: {
        userId: true,
      },
    });

    if (!mentor) {
      throw new NotFoundException('Mentor profile not found');
    }

    if (mentor.userId === reviewerId) {
      throw new BadRequestException('You cannot review yourself');
    }

    try {
      return await this.prisma.review.create({
        data: {
          reviewerId,
          mentorProfileId,
          rating: dto.rating,
          comment: dto.comment,
        },
        include: REVIEW_PUBLIC_INCLUDE,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('You have already reviewed this mentor');
      }

      throw error;
    }
  }

  async findAll(
    mentorProfileId: string,
    query: PaginationQueryDto,
  ): Promise<{ items: ReviewResponseDto[]; meta: PaginationMetaDto }> {
    const skip = (query.page - 1) * query.limit;

    if (!Number.isSafeInteger(skip)) {
      throw new BadRequestException('Page offset is too large');
    }

    const mentor = await this.prisma.mentorProfile.findUnique({
      where: {
        id: mentorProfileId,
        isActive: true,
      },
      select: {
        id: true,
      },
    });

    if (!mentor) {
      throw new NotFoundException('Mentor profile not found');
    }

    const where: Prisma.ReviewWhereInput = {
      mentorProfileId,
    };

    const [items, totalItems] = await this.prisma.$transaction(
      [
        this.prisma.review.findMany({
          where,
          include: REVIEW_PUBLIC_INCLUDE,
          skip,
          take: query.limit,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
        this.prisma.review.count({ where }),
      ],
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      },
    );

    return {
      items,
      meta: PaginationMetaDto.create(totalItems, items.length, query),
    };
  }
  async findOwnReview(
    reviewerId: string,
    mentorProfileId: string,
  ): Promise<ReviewResponseDto | null> {
    return this.prisma.review.findFirst({
      where: {
        reviewerId,
        mentorProfileId,
        mentorProfile: {
          isActive: true,
        },
      },
      include: REVIEW_PUBLIC_INCLUDE,
    });
  }

  async update(
    reviewerId: string,
    reviewId: string,
    dto: UpdateReviewDto,
  ): Promise<ReviewResponseDto> {
    if (
      dto.rating === null ||
      (dto.rating === undefined && dto.comment === undefined)
    ) {
      throw new BadRequestException('Invalid review update');
    }

    try {
      return await this.prisma.review.update({
        where: {
          id: reviewId,
          reviewerId,
        },
        data: {
          rating: dto.rating,
          comment: dto.comment,
        },
        include: REVIEW_PUBLIC_INCLUDE,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Review not found');
      }

      throw error;
    }
  }

  async remove(reviewerId: string, reviewId: string): Promise<void> {
    try {
      await this.prisma.review.delete({
        where: {
          id: reviewId,
          reviewerId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Review not found');
      }

      throw error;
    }
  }
}
