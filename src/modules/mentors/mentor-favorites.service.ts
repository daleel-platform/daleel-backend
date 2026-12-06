import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { MentorQueryDto } from './dto/mentor-query.dto.js';
import { PaginatedMentorResponseDto } from './dto/mentor-response.dto.js';
import {
  FavoriteMentorIdsResponseDto,
  FavoriteMentorStatusDto,
} from './dto/favorite-mentor-response.dto.js';
import { MENTOR_PUBLIC_INCLUDE, NO_EMBEDDING } from './mentors.service.js';

@Injectable()
export class MentorFavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async add(
    userId: string,
    mentorProfileId: string,
  ): Promise<FavoriteMentorStatusDto> {
    await this.users.findById(userId);

    const mentor = await this.prisma.mentorProfile.findUnique({
      where: { id: mentorProfileId, isActive: true },
      select: { id: true, userId: true },
    });
    if (!mentor) {
      throw new NotFoundException('Mentor profile not found');
    }
    if (mentor.userId === userId) {
      throw new BadRequestException(
        'You cannot favorite your own mentor profile',
      );
    }

    await this.prisma.favoriteMentor.upsert({
      where: {
        userId_mentorProfileId: {
          userId,
          mentorProfileId,
        },
      },
      create: { userId, mentorProfileId },
      update: {},
    });

    return { mentorId: mentorProfileId, isFavorited: true };
  }

  async remove(
    userId: string,
    mentorProfileId: string,
  ): Promise<FavoriteMentorStatusDto> {
    await this.prisma.favoriteMentor.deleteMany({
      where: { userId, mentorProfileId },
    });

    return { mentorId: mentorProfileId, isFavorited: false };
  }

  async findAll(
    userId: string,
    query: MentorQueryDto,
  ): Promise<PaginatedMentorResponseDto> {
    const skip = (query.page - 1) * query.limit;
    if (!Number.isSafeInteger(skip)) {
      throw new BadRequestException('Page offset is too large');
    }

    const where: Prisma.FavoriteMentorWhereInput = {
      userId,
      mentorProfile: {
        isActive: true,
        ...(query.skills?.length ? { skills: { hasSome: query.skills } } : {}),
        ...(query.minExperience !== undefined
          ? { yearsOfExperience: { gte: query.minExperience } }
          : {}),
        ...(query.search
          ? {
              OR: [
                { headline: { contains: query.search, mode: 'insensitive' } },
                {
                  user: {
                    name: { contains: query.search, mode: 'insensitive' },
                  },
                },
              ],
            }
          : {}),
      },
    };

    const [favorites, totalItems] = await this.prisma.$transaction(
      [
        this.prisma.favoriteMentor.findMany({
          where,
          include: {
            mentorProfile: {
              include: MENTOR_PUBLIC_INCLUDE,
              omit: NO_EMBEDDING,
            },
          },
          skip,
          take: query.limit,
          orderBy: [{ createdAt: 'desc' }, { mentorProfileId: 'asc' }],
        }),
        this.prisma.favoriteMentor.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const items = favorites.map((favorite) => favorite.mentorProfile);

    return {
      items,
      meta: PaginationMetaDto.create(totalItems, items.length, query),
    };
  }

  async findFavoriteIds(userId: string): Promise<FavoriteMentorIdsResponseDto> {
    const favorites = await this.prisma.favoriteMentor.findMany({
      where: {
        userId,
        mentorProfile: { isActive: true },
      },
      select: { mentorProfileId: true },
      orderBy: [{ createdAt: 'desc' }, { mentorProfileId: 'asc' }],
    });

    return {
      mentorIds: favorites.map((favorite) => favorite.mentorProfileId),
    };
  }
}
