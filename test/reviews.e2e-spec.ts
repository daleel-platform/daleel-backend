import {
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { StorageService } from '../src/modules/storage/storage.service.js';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';

describe('Reviews (PostgreSQL e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const marker = randomUUID();
  const ids: string[] = [];
  const tokens: string[] = [];

  let mentorId: string;

  const mentorsBase = '/api/v1/mentors';
  const reviewsBase = '/api/v1/reviews';

  const mentorReviewsPath = (): string => `${mentorsBase}/${mentorId}/reviews`;

  const storage = {
    uploadFile: vi.fn(),
    deleteFile: vi.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();

    app = module.createNestApplication();

    app.setGlobalPrefix('api');

    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: '1',
    });

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();

    prisma = app.get(PrismaService);

    for (let i = 0; i < 3; i++) {
      const user = await prisma.user.create({
        data: {
          email: `review-${marker}-${i}@example.com`,
          name: `Review User ${marker} ${i}`,
          passwordHash: 'private-password',
        },
      });

      ids.push(user.id);

      tokens.push(
        await app.get(JwtService).signAsync(
          { sub: user.id },
          {
            secret: app.get(ConfigService).getOrThrow<string>('JWT_SECRET'),
            expiresIn: 900,
          },
        ),
      );
    }

    const mentor = await prisma.mentorProfile.create({
      data: {
        userId: ids[0],
        headline: `Review Mentor ${marker}`,
        about: 'Teaching backend development',
        skills: ['NestJS'],
        yearsOfExperience: 5,
        isActive: true,
      },
    });

    mentorId = mentor.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: { id: { in: ids } },
      });
    }

    if (app) await app.close();
  });

  it('requires authentication for all review writes', async () => {
    await request(app.getHttpServer())
      .post(mentorReviewsPath())
      .send({ rating: 5 })
      .expect(401);

    await request(app.getHttpServer())
      .patch(`${reviewsBase}/${randomUUID()}`)
      .send({ rating: 4 })
      .expect(401);

    await request(app.getHttpServer())
      .delete(`${reviewsBase}/${randomUUID()}`)
      .expect(401);
  });

  it('validates rating and comment input', async () => {
    for (const invalid of [
      {},
      { rating: 0 },
      { rating: 6 },
      { rating: -1 },
      { rating: 2.5 },
      { rating: '5' },
      { rating: null },
      { rating: 5, comment: 123 },
      { rating: 5, reviewerId: ids[0] },
      { rating: 5, comment: 'a'.repeat(1001) },
    ]) {
      await request(app.getHttpServer())
        .post(mentorReviewsPath())
        .auth(tokens[1], { type: 'bearer' })
        .send(invalid)
        .expect(400);
    }
  });

  it('prevents mentors from reviewing themselves', async () => {
    await request(app.getHttpServer())
      .post(mentorReviewsPath())
      .auth(tokens[0], { type: 'bearer' })
      .send({ rating: 5 })
      .expect(400);
  });

  it('returns 404 for missing mentors', async () => {
    const path = `${mentorsBase}/${randomUUID()}/reviews`;

    await request(app.getHttpServer())
      .post(path)
      .auth(tokens[1], { type: 'bearer' })
      .send({ rating: 5 })
      .expect(404);

    await request(app.getHttpServer()).get(path).expect(404);
  });

  it('rejects invalid UUIDs and pagination parameters', async () => {
    await request(app.getHttpServer())
      .get(`${mentorsBase}/invalid/reviews`)
      .expect(400);

    for (const query of [
      { page: 0 },
      { page: 1.5 },
      { limit: 0 },
      { limit: 51 },
    ]) {
      await request(app.getHttpServer())
        .get(mentorReviewsPath())
        .query(query)
        .expect(400);
    }
  });
  it('returns null when the user has not reviewed the mentor', async () => {
    const response = await request(app.getHttpServer())
      .get(`${mentorReviewsPath()}/me`)
      .auth(tokens[1], { type: 'bearer' })
      .expect(200);

    expect(response.body.data).toBeNull();
  });
  it('creates, lists, updates and deletes reviews with correct rating statistics', async () => {
    const initial = await request(app.getHttpServer())
      .get(`${mentorsBase}/${mentorId}`)
      .expect(200);

    expect(initial.body.data).toMatchObject({
      averageRating: null,
      reviewCount: 0,
    });

    const created = await request(app.getHttpServer())
      .post(mentorReviewsPath())
      .auth(tokens[1], { type: 'bearer' })
      .send({
        rating: 5,
        comment: '   Very helpful mentor   ',
      })
      .expect(201);

    const reviewId: string = created.body.data.id;
    const ownReview = await request(app.getHttpServer())
      .get(`${mentorReviewsPath()}/me`)
      .auth(tokens[1], { type: 'bearer' })
      .expect(200);

    expect(ownReview.body.data).toMatchObject({
      id: reviewId,
      rating: 5,
    });
    expect(created.body.data).toMatchObject({
      rating: 5,
      comment: 'Very helpful mentor',
      mentorProfileId: mentorId,
      reviewer: {
        id: ids[1],
        name: `Review User ${marker} 1`,
        avatarUrl: null,
      },
    });

    expect(created.body.data.reviewer.passwordHash).toBeUndefined();

    await request(app.getHttpServer())
      .post(mentorReviewsPath())
      .auth(tokens[1], { type: 'bearer' })
      .send({ rating: 4 })
      .expect(409);

    const second = await request(app.getHttpServer())
      .post(mentorReviewsPath())
      .auth(tokens[2], { type: 'bearer' })
      .send({ rating: 3 })
      .expect(201);

    const secondReviewId: string = second.body.data.id;

    expect(second.body.data.comment).toBeNull();

    const listed = await request(app.getHttpServer())
      .get(mentorReviewsPath())
      .query({ page: 1, limit: 1 })
      .expect(200);

    expect(listed.body.data.items).toHaveLength(1);

    expect(listed.body.data.meta).toMatchObject({
      totalItems: 2,
      itemCount: 1,
      totalPages: 2,
      currentPage: 1,
      hasNextPage: true,
    });

    const profile = await request(app.getHttpServer())
      .get(`${mentorsBase}/${mentorId}`)
      .expect(200);

    expect(profile.body.data).toMatchObject({
      averageRating: 4,
      reviewCount: 2,
    });

    const mentors = await request(app.getHttpServer())
      .get(mentorsBase)
      .query({ search: marker })
      .expect(200);

    expect(mentors.body.data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: mentorId,
          averageRating: 4,
          reviewCount: 2,
        }),
      ]),
    );

    await request(app.getHttpServer())
      .patch(`${reviewsBase}/${reviewId}`)
      .auth(tokens[2], { type: 'bearer' })
      .send({ rating: 1 })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`${reviewsBase}/${reviewId}`)
      .auth(tokens[2], { type: 'bearer' })
      .expect(404);

    for (const invalid of [
      {},
      { rating: 0 },
      { rating: 6 },
      { rating: null },
    ]) {
      await request(app.getHttpServer())
        .patch(`${reviewsBase}/${reviewId}`)
        .auth(tokens[1], { type: 'bearer' })
        .send(invalid)
        .expect(400);
    }

    const updated = await request(app.getHttpServer())
      .patch(`${reviewsBase}/${reviewId}`)
      .auth(tokens[1], { type: 'bearer' })
      .send({
        rating: 4,
        comment: 'Updated review',
      })
      .expect(200);

    expect(updated.body.data).toMatchObject({
      rating: 4,
      comment: 'Updated review',
    });
    const cleared = await request(app.getHttpServer())
      .patch(`${reviewsBase}/${reviewId}`)
      .auth(tokens[1], { type: 'bearer' })
      .send({ comment: null })
      .expect(200);

    expect(cleared.body.data).toMatchObject({
      rating: 4,
      comment: null,
    });
    const whitespace = await request(app.getHttpServer())
      .patch(`${reviewsBase}/${reviewId}`)
      .auth(tokens[1], { type: 'bearer' })
      .send({ comment: '   ' })
      .expect(200);

    expect(whitespace.body.data.comment).toBeNull();

    const updatedProfile = await request(app.getHttpServer())
      .get(`${mentorsBase}/${mentorId}`)
      .expect(200);

    expect(updatedProfile.body.data).toMatchObject({
      averageRating: 3.5,
      reviewCount: 2,
    });

    await request(app.getHttpServer())
      .delete(`${reviewsBase}/${reviewId}`)
      .auth(tokens[1], { type: 'bearer' })
      .expect(204);

    const afterDelete = await request(app.getHttpServer())
      .get(`${mentorsBase}/${mentorId}`)
      .expect(200);

    expect(afterDelete.body.data).toMatchObject({
      averageRating: 3,
      reviewCount: 1,
    });

    await request(app.getHttpServer())
      .delete(`${reviewsBase}/${secondReviewId}`)
      .auth(tokens[2], { type: 'bearer' })
      .expect(204);

    const finalProfile = await request(app.getHttpServer())
      .get(`${mentorsBase}/${mentorId}`)
      .expect(200);

    expect(finalProfile.body.data).toMatchObject({
      averageRating: null,
      reviewCount: 0,
    });

    const empty = await request(app.getHttpServer())
      .get(mentorReviewsPath())
      .expect(200);

    expect(empty.body.data.items).toEqual([]);
    expect(empty.body.data.meta.totalItems).toBe(0);
  });
});
