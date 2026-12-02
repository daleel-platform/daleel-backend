import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { MentorsService } from './mentors.service.js';
import { MentorQueryDto } from './dto/mentor-query.dto.js';
import { MentorEmbeddingService } from './mentor-embedding.service.js';

const error = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('Database error', {
    code,
    clientVersion: '7',
  });
describe('MentorsService', () => {
  let service: MentorsService;
  const profile = { id: 'mentor-id', headline: 'Mentor' };
  const mentorProfile = {
    create: vi.fn(),
    update: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  };

  const review = {
    aggregate: vi.fn(),
    groupBy: vi.fn(),
  };

  const prisma = {
    mentorProfile,
    review,
    $transaction: vi.fn(),
  };

  const users = { findById: vi.fn() };
  const embeddings = { refresh: vi.fn() };
  beforeEach(async () => {
    vi.resetAllMocks();
    review.aggregate.mockResolvedValue({
      _avg: { rating: null },
      _count: { rating: 0 },
    });
    review.groupBy.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        MentorsService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: users },
        { provide: MentorEmbeddingService, useValue: embeddings },
      ],
    }).compile();
    service = module.get(MentorsService);
  });
  it('creates a profile for the authenticated user and converts duplicate races to conflict', async () => {
    const dto = {
      headline: 'Mentor',
      about: 'About',
      skills: [],
      yearsOfExperience: 0,
    };
    mentorProfile.create.mockResolvedValue(profile);
    expect(await service.create('owner', dto)).toEqual(profile);
    expect(users.findById).toHaveBeenCalledWith('owner');
    expect(mentorProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { ...dto, userId: 'owner' },
        omit: { embedding: true, embeddingModel: true },
      }),
    );
    expect(embeddings.refresh).toHaveBeenCalledWith('mentor-id', profile);
    mentorProfile.create.mockRejectedValue(error('P2002'));
    await expect(service.create('owner', dto)).rejects.toMatchObject({
      status: 409,
    });
    mentorProfile.create.mockRejectedValue(new Error('Unavailable'));
    await expect(service.create('owner', dto)).rejects.toThrow('Unavailable');
  });
  it('updates and changes status by owner only; missing profiles return 404', async () => {
    mentorProfile.update.mockResolvedValue(profile);
    expect(await service.update('owner', { headline: 'New' })).toEqual(profile);
    expect(mentorProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'owner' },
        data: { headline: 'New', embeddingModel: null },
      }),
    );
    expect(embeddings.refresh).toHaveBeenCalledWith('mentor-id', profile);
    embeddings.refresh.mockClear();
    expect(await service.setStatus('owner', false)).toEqual(profile);
    expect(mentorProfile.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { userId: 'owner' },
        data: { isActive: false },
      }),
    );
    // Activating/deactivating does not change the text, so no re-embedding.
    expect(embeddings.refresh).not.toHaveBeenCalled();
    mentorProfile.update.mockRejectedValue(error('P2025'));
    await expect(service.update('missing', {})).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.setStatus('missing', false)).rejects.toMatchObject({
      status: 404,
    });
  });
  it('persists work experiences on create and replaces them atomically on update', async () => {
    mentorProfile.create.mockResolvedValue(profile);
    await service.create('owner', {
      headline: 'Staff Engineer',
      about: 'Distributed systems',
      skills: ['TypeScript'],
      yearsOfExperience: 8,
      experiences: [
        {
          title: 'Staff Engineer',
          company: 'Stripe',
          startYear: 2022,
          summary: 'Led ledger services.',
        },
        {
          title: 'Senior Engineer',
          company: 'Acme',
          startYear: 2019,
          endYear: 2022,
          summary: 'Built APIs.',
        },
      ],
    });
    expect(mentorProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          experiences: {
            create: [
              {
                title: 'Staff Engineer',
                company: 'Stripe',
                startYear: 2022,
                endYear: null,
                summary: 'Led ledger services.',
              },
              {
                title: 'Senior Engineer',
                company: 'Acme',
                startYear: 2019,
                endYear: 2022,
                summary: 'Built APIs.',
              },
            ],
          },
        }),
      }),
    );

    mentorProfile.update.mockResolvedValue(profile);
    await service.update('owner', {
      experiences: [
        {
          title: 'Principal Engineer',
          company: 'Stripe',
          startYear: 2024,
          endYear: null,
          summary: 'Architecture lead.',
        },
      ],
    });
    expect(mentorProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'owner' },
        data: expect.objectContaining({
          experiences: {
            deleteMany: {},
            create: [
              {
                title: 'Principal Engineer',
                company: 'Stripe',
                startYear: 2024,
                endYear: null,
                summary: 'Architecture lead.',
              },
            ],
          },
          embeddingModel: null,
        }),
      }),
    );
  });
  it('only retrieves active public profiles', async () => {
    mentorProfile.findUnique.mockResolvedValue(profile);

    expect(await service.findOne('mentor-id')).toEqual({
      ...profile,
      averageRating: null,
      reviewCount: 0,
    });

    expect(mentorProfile.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'mentor-id', isActive: true },
      }),
    );
    mentorProfile.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toMatchObject({
      status: 404,
    });

    expect(review.aggregate).toHaveBeenCalledTimes(1);
  });

  it('returns the average rating and review count for a mentor', async () => {
    mentorProfile.findUnique.mockResolvedValue(profile);

    review.aggregate.mockResolvedValue({
      _avg: { rating: 4.5 },
      _count: { rating: 4 },
    });

    const result = await service.findOne('mentor-id');

    expect(result).toEqual({
      ...profile,
      averageRating: 4.5,
      reviewCount: 4,
    });

    expect(review.aggregate).toHaveBeenCalledWith({
      where: { mentorProfileId: 'mentor-id' },
      _avg: { rating: true },
      _count: { rating: true },
    });
  });

  it('returns null average and zero count for a mentor without reviews', async () => {
    mentorProfile.findUnique.mockResolvedValue(profile);

    const result = await service.findOne('mentor-id');

    expect(result.averageRating).toBeNull();
    expect(result.reviewCount).toBe(0);
  });

  it('combines filters and uses the same predicate for count and page within a transaction', async () => {
    prisma.$transaction.mockResolvedValue([[profile], 3]);
    const result = await service.findAll({
      page: 2,
      limit: 2,
      skills: ['NestJS'],
      minExperience: 0,
      search: 'mentor',
    });
    const options = mentorProfile.findMany.mock.calls[0][0];
    expect(options).toMatchObject({
      skip: 2,
      take: 2,
      where: {
        isActive: true,
        skills: { hasSome: ['NestJS'] },
        yearsOfExperience: { gte: 0 },
        OR: [
          { headline: { contains: 'mentor', mode: 'insensitive' } },
          { user: { name: { contains: 'mentor', mode: 'insensitive' } } },
        ],
      },
    });

    expect(mentorProfile.count).toHaveBeenCalledWith({
      where: options.where,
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
  it('returns rating statistics for multiple mentors using one grouped query', async () => {
    const secondProfile = {
      id: 'mentor-2',
      headline: 'Second Mentor',
    };

    const thirdProfile = {
      id: 'mentor-3',
      headline: 'Third Mentor',
    };

    prisma.$transaction.mockResolvedValue([
      [profile, secondProfile, thirdProfile],
      3,
    ]);

    review.groupBy.mockResolvedValue([
      {
        mentorProfileId: 'mentor-id',
        _avg: { rating: 4.5 },
        _count: { rating: 4 },
      },
      {
        mentorProfileId: 'mentor-2',
        _avg: { rating: 3 },
        _count: { rating: 2 },
      },
    ]);

    const result = await service.findAll(new MentorQueryDto());

    expect(result.items).toEqual([
      {
        ...profile,
        averageRating: 4.5,
        reviewCount: 4,
      },
      {
        ...secondProfile,
        averageRating: 3,
        reviewCount: 2,
      },
      {
        ...thirdProfile,
        averageRating: null,
        reviewCount: 0,
      },
    ]);

    expect(review.groupBy).toHaveBeenCalledTimes(1);

    expect(review.groupBy).toHaveBeenCalledWith({
      by: ['mentorProfileId'],
      where: {
        mentorProfileId: {
          in: ['mentor-id', 'mentor-2', 'mentor-3'],
        },
      },
      _avg: { rating: true },
      _count: { rating: true },
    });

    expect(review.aggregate).not.toHaveBeenCalled();
  });

  it('handles empty pages and rejects unsafe offsets', async () => {
    prisma.$transaction.mockResolvedValue([[], 0]);
    expect((await service.findAll(new MentorQueryDto())).meta).toMatchObject({
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    expect(review.groupBy).not.toHaveBeenCalled();
    await expect(
      service.findAll({ page: Number.MAX_SAFE_INTEGER, limit: 50 }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
