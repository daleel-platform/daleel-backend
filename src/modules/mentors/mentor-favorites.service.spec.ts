import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { MentorQueryDto } from './dto/mentor-query.dto.js';
import { MentorFavoritesService } from './mentor-favorites.service.js';

describe('MentorFavoritesService', () => {
  let service: MentorFavoritesService;

  const mentorProfile = {
    findUnique: vi.fn(),
  };
  const favoriteMentor = {
    upsert: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  };
  const prisma = {
    mentorProfile,
    favoriteMentor,
    $transaction: vi.fn(),
  };
  const users = {
    findById: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        MentorFavoritesService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: users },
      ],
    }).compile();

    service = module.get(MentorFavoritesService);
  });

  it('adds an active mentor to favorites idempotently', async () => {
    mentorProfile.findUnique.mockResolvedValue({
      id: 'mentor-1',
      userId: 'other-user',
    });
    favoriteMentor.upsert.mockResolvedValue({});

    const result = await service.add('user-1', 'mentor-1');

    expect(users.findById).toHaveBeenCalledWith('user-1');
    expect(mentorProfile.findUnique).toHaveBeenCalledWith({
      where: { id: 'mentor-1', isActive: true },
      select: { id: true, userId: true },
    });
    expect(favoriteMentor.upsert).toHaveBeenCalledWith({
      where: {
        userId_mentorProfileId: {
          userId: 'user-1',
          mentorProfileId: 'mentor-1',
        },
      },
      create: { userId: 'user-1', mentorProfileId: 'mentor-1' },
      update: {},
    });
    expect(result).toEqual({ mentorId: 'mentor-1', isFavorited: true });
  });

  it('rejects missing or inactive mentors with 404', async () => {
    mentorProfile.findUnique.mockResolvedValue(null);

    await expect(service.add('user-1', 'missing')).rejects.toMatchObject({
      status: 404,
    });
    expect(favoriteMentor.upsert).not.toHaveBeenCalled();
  });

  it('rejects favoriting your own mentor profile with 400', async () => {
    mentorProfile.findUnique.mockResolvedValue({
      id: 'mentor-1',
      userId: 'user-1',
    });

    await expect(service.add('user-1', 'mentor-1')).rejects.toMatchObject({
      status: 400,
    });
    expect(favoriteMentor.upsert).not.toHaveBeenCalled();
  });

  it('removes a mentor from favorites idempotently', async () => {
    favoriteMentor.deleteMany.mockResolvedValue({ count: 1 });

    const result = await service.remove('user-1', 'mentor-1');

    expect(favoriteMentor.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', mentorProfileId: 'mentor-1' },
    });
    expect(result).toEqual({ mentorId: 'mentor-1', isFavorited: false });
  });

  it('lists paginated active favorite mentors ordered by newest first', async () => {
    const profile = { id: 'mentor-1', headline: 'Staff Engineer' };
    prisma.$transaction.mockResolvedValue([[{ mentorProfile: profile }], 1]);

    const query = Object.assign(new MentorQueryDto(), {
      page: 1,
      limit: 10,
      search: 'Staff',
      skills: ['TypeScript'],
      minExperience: 5,
    });
    const result = await service.findAll('user-1', query);

    expect(favoriteMentor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          mentorProfile: {
            isActive: true,
            skills: { hasSome: ['TypeScript'] },
            yearsOfExperience: { gte: 5 },
            OR: [
              { headline: { contains: 'Staff', mode: 'insensitive' } },
              { user: { name: { contains: 'Staff', mode: 'insensitive' } } },
            ],
          },
        },
        skip: 0,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { mentorProfileId: 'asc' }],
      }),
    );
    expect(result).toEqual({
      items: [profile],
      meta: {
        totalItems: 1,
        itemCount: 1,
        itemsPerPage: 10,
        totalPages: 1,
        currentPage: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
  });

  it('returns active favorited mentor IDs', async () => {
    favoriteMentor.findMany.mockResolvedValue([
      { mentorProfileId: 'mentor-2' },
      { mentorProfileId: 'mentor-1' },
    ]);

    const result = await service.findFavoriteIds('user-1');

    expect(favoriteMentor.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', mentorProfile: { isActive: true } },
      select: { mentorProfileId: true },
      orderBy: [{ createdAt: 'desc' }, { mentorProfileId: 'asc' }],
    });
    expect(result).toEqual({ mentorIds: ['mentor-2', 'mentor-1'] });
  });
});
