import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';
import { ReviewsService } from './reviews.service.js';
import { NotFoundException } from '@nestjs/common';
import { UsersService } from '../users/users.service.js';

const error = (code: string): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError('Database error', {
    code,
    clientVersion: '7',
  });

describe('ReviewsService', () => {
  let service: ReviewsService;

  const review = {
    id: 'review-id',
    reviewerId: 'reviewer-id',
    mentorProfileId: 'mentor-id',
    rating: 5,
    comment: 'Very helpful mentor',
    createdAt: new Date(),
    updatedAt: new Date(),
    reviewer: {
      id: 'reviewer-id',
      name: 'Reviewer',
      avatarUrl: null,
    },
  };

  const mentorProfile = {
    findUnique: vi.fn(),
  };

  const reviews = {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };

  const users = {
    findById: vi.fn(),
  };

  const prisma = {
    mentorProfile,
    review: reviews,
    $transaction: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    users.findById.mockResolvedValue({
      id: 'reviewer-id',
    });

    const module = await Test.createTestingModule({
      providers: [
        ReviewsService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: users },
      ],
    }).compile();

    service = module.get(ReviewsService);
  });

  describe('create', () => {
    it('creates a review for an active mentor', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        userId: 'mentor-owner-id',
      });

      reviews.create.mockResolvedValue(review);

      const dto = {
        rating: 5,
        comment: 'Very helpful mentor',
      };

      expect(await service.create('reviewer-id', 'mentor-id', dto)).toEqual(
        review,
      );

      expect(mentorProfile.findUnique).toHaveBeenCalledWith({
        where: { id: 'mentor-id', isActive: true },
        select: { userId: true },
      });

      expect(reviews.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            reviewerId: 'reviewer-id',
            mentorProfileId: 'mentor-id',
            ...dto,
          },
        }),
      );
    });

    it('allows a rating without a written comment', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        userId: 'mentor-owner-id',
      });

      reviews.create.mockResolvedValue({
        ...review,
        comment: null,
      });

      const result = await service.create('reviewer-id', 'mentor-id', {
        rating: 5,
      });

      expect(result.comment).toBeNull();
      expect(result.rating).toBe(5);
    });

    it('rejects reviews for missing or inactive mentors', async () => {
      mentorProfile.findUnique.mockResolvedValue(null);

      await expect(
        service.create('reviewer-id', 'missing', { rating: 5 }),
      ).rejects.toMatchObject({ status: 404 });

      expect(reviews.create).not.toHaveBeenCalled();
    });

    it('prevents users from reviewing themselves', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        userId: 'reviewer-id',
      });

      await expect(
        service.create('reviewer-id', 'mentor-id', { rating: 5 }),
      ).rejects.toMatchObject({ status: 400 });

      expect(reviews.create).not.toHaveBeenCalled();
    });

    it('converts duplicate reviews to conflict', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        userId: 'mentor-owner-id',
      });

      reviews.create.mockRejectedValue(error('P2002'));

      await expect(
        service.create('reviewer-id', 'mentor-id', { rating: 5 }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('rethrows unexpected database errors', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        userId: 'mentor-owner-id',
      });

      reviews.create.mockRejectedValue(new Error('Unavailable'));

      await expect(
        service.create('reviewer-id', 'mentor-id', { rating: 5 }),
      ).rejects.toThrow('Unavailable');
    });
  });

  describe('findAll', () => {
    it('rejects reviews from deleted users', async () => {
      users.findById.mockRejectedValue(new NotFoundException('User not found'));

      await expect(
        service.create('reviewer-id', 'mentor-id', { rating: 5 }),
      ).rejects.toMatchObject({ status: 404 });

      expect(reviews.create).not.toHaveBeenCalled();
    });

    it('returns paginated reviews for an active mentor', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        id: 'mentor-id',
      });

      prisma.$transaction.mockResolvedValue([[review], 3]);

      const result = await service.findAll('mentor-id', {
        page: 2,
        limit: 2,
      });

      expect(result.items).toEqual([review]);

      expect(reviews.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { mentorProfileId: 'mentor-id' },
          skip: 2,
          take: 2,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
      );

      expect(reviews.count).toHaveBeenCalledWith({
        where: { mentorProfileId: 'mentor-id' },
      });

      expect(result.meta).toEqual({
        totalItems: 3,
        itemCount: 1,
        itemsPerPage: 2,
        totalPages: 2,
        currentPage: 2,
        hasNextPage: false,
        hasPreviousPage: true,
      });
    });

    it('returns an empty list when the mentor has no reviews', async () => {
      mentorProfile.findUnique.mockResolvedValue({
        id: 'mentor-id',
      });

      prisma.$transaction.mockResolvedValue([[], 0]);

      const result = await service.findAll(
        'mentor-id',
        new PaginationQueryDto(),
      );

      expect(result.items).toEqual([]);

      expect(result.meta).toMatchObject({
        totalItems: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      });
    });

    it('returns 404 for missing or inactive mentors', async () => {
      mentorProfile.findUnique.mockResolvedValue(null);

      await expect(
        service.findAll('missing', new PaginationQueryDto()),
      ).rejects.toMatchObject({ status: 404 });

      expect(reviews.findMany).not.toHaveBeenCalled();
    });

    it('rejects unsafe pagination offsets', async () => {
      await expect(
        service.findAll('mentor-id', {
          page: Number.MAX_SAFE_INTEGER,
          limit: 50,
        }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('findOwnReview', () => {
    it('returns the current user review for a mentor', async () => {
      reviews.findFirst.mockResolvedValue(review);

      const result = await service.findOwnReview('reviewer-id', 'mentor-id');

      expect(result).toEqual(review);

      expect(reviews.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            reviewerId: 'reviewer-id',
            mentorProfileId: 'mentor-id',
            mentorProfile: {
              isActive: true,
            },
          },
        }),
      );
    });

    it('returns null when the user has not reviewed the mentor', async () => {
      reviews.findFirst.mockResolvedValue(null);

      const result = await service.findOwnReview('reviewer-id', 'mentor-id');

      expect(result).toBeNull();
    });
  });

  describe('update', () => {
    it('allows reviewers to clear their comment', async () => {
      reviews.update.mockResolvedValue({
        ...review,
        comment: null,
      });

      const result = await service.update('reviewer-id', 'review-id', {
        comment: null,
      });

      expect(result.comment).toBeNull();

      expect(reviews.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'review-id',
            reviewerId: 'reviewer-id',
          },
          data: {
            rating: undefined,
            comment: null,
          },
        }),
      );
    });
    it('allows reviewers to update their own reviews', async () => {
      const dto = {
        rating: 4,
        comment: 'Updated comment',
      };

      reviews.update.mockResolvedValue({
        ...review,
        ...dto,
      });

      const result = await service.update('reviewer-id', 'review-id', dto);

      expect(result.rating).toBe(4);
      expect(result.comment).toBe('Updated comment');

      expect(reviews.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'review-id',
            reviewerId: 'reviewer-id',
          },
          data: dto,
        }),
      );
    });

    it('returns 404 for missing reviews or reviews owned by another user', async () => {
      reviews.update.mockRejectedValue(error('P2025'));

      await expect(
        service.update('another-user', 'review-id', {
          rating: 3,
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('rejects empty updates', async () => {
      await expect(
        service.update('reviewer-id', 'review-id', {}),
      ).rejects.toMatchObject({ status: 400 });

      expect(reviews.update).not.toHaveBeenCalled();
    });

    it('rethrows unexpected database errors', async () => {
      reviews.update.mockRejectedValue(new Error('Unavailable'));

      await expect(
        service.update('reviewer-id', 'review-id', {
          rating: 4,
        }),
      ).rejects.toThrow('Unavailable');
    });
  });

  describe('remove', () => {
    it('allows reviewers to delete their own reviews', async () => {
      reviews.delete.mockResolvedValue(review);

      await expect(
        service.remove('reviewer-id', 'review-id'),
      ).resolves.toBeUndefined();

      expect(reviews.delete).toHaveBeenCalledWith({
        where: {
          id: 'review-id',
          reviewerId: 'reviewer-id',
        },
      });
    });

    it('returns 404 for missing reviews or reviews owned by another user', async () => {
      reviews.delete.mockRejectedValue(error('P2025'));

      await expect(
        service.remove('another-user', 'review-id'),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('rethrows unexpected database errors', async () => {
      reviews.delete.mockRejectedValue(new Error('Unavailable'));

      await expect(service.remove('reviewer-id', 'review-id')).rejects.toThrow(
        'Unavailable',
      );
    });
  });
});
