import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { MeetingStatus, SessionStatus } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const HOUR_MS = 60 * 60_000;

interface SlotBody {
  startAt: string;
  endAt: string;
}

describe('Session booking (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let mentorId: string;
  let mentorUserId: string;
  let menteeId: string;
  let tokens: Record<'mentor' | 'mentee' | 'mentee2' | 'outsider', string>;
  let bookedSlot: SlotBody;
  let sessionId: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();

    prisma = app.get(PrismaService);
    const jwtService = app.get(JwtService);
    const jwtSecret = app.get(ConfigService).getOrThrow<string>('JWT_SECRET');

    await prisma.user.deleteMany({
      where: { email: { contains: 'sessions-e2e' } },
    });

    const createUser = (key: string) =>
      prisma.user.create({
        data: {
          email: `sessions-e2e-${key}@example.com`,
          name: `Sessions ${key}`,
          passwordHash: 'hash',
        },
      });
    const [mentorUser, mentee, mentee2, outsider] = await Promise.all([
      createUser('mentor'),
      createUser('mentee'),
      createUser('mentee2'),
      createUser('outsider'),
    ]);
    mentorUserId = mentorUser.id;
    menteeId = mentee.id;

    const profile = await prisma.mentorProfile.create({
      data: {
        userId: mentorUser.id,
        headline: 'Staff Engineer',
        about: 'I help engineers grow.',
        skills: ['System Design'],
      },
    });
    mentorId = profile.id;

    const sign = (sub: string) =>
      jwtService.signAsync({ sub }, { secret: jwtSecret, expiresIn: 900 });
    tokens = {
      mentor: await sign(mentorUser.id),
      mentee: await sign(mentee.id),
      mentee2: await sign(mentee2.id),
      outsider: await sign(outsider.id),
    };
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: { email: { contains: 'sessions-e2e' } },
      });
    }
    if (app) await app.close();
  });

  describe('availability', () => {
    it('rejects users without a mentor profile', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/mentors/me/availability')
        .set(auth(tokens.mentee))
        .send({ timezone: 'UTC', windows: [] })
        .expect(404);
    });

    it('rejects an invalid timezone', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/mentors/me/availability')
        .set(auth(tokens.mentor))
        .send({ timezone: 'Not/AZone', windows: [] })
        .expect(400);
    });

    it('rejects badly formatted times', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/mentors/me/availability')
        .set(auth(tokens.mentor))
        .send({
          timezone: 'UTC',
          windows: [{ dayOfWeek: 1, startTime: '9am', endTime: '17:00' }],
        })
        .expect(400);
    });

    it('replaces and returns the weekly availability', async () => {
      // Every day, all day, so slots exist whenever the test runs.
      const windows = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        startTime: '00:00',
        endTime: '24:00',
      }));

      const put = await request(app.getHttpServer())
        .put('/api/v1/mentors/me/availability')
        .set(auth(tokens.mentor))
        .send({ timezone: 'UTC', windows })
        .expect(200);
      expect(put.body.data).toEqual({ timezone: 'UTC', windows });

      const get = await request(app.getHttpServer())
        .get('/api/v1/mentors/me/availability')
        .set(auth(tokens.mentor))
        .expect(200);
      expect(get.body.data.windows).toHaveLength(7);
    });
  });

  describe('slots', () => {
    it('rejects a duration other than 30 or 60', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/mentors/${mentorId}/slots?duration=45`)
        .set(auth(tokens.mentee))
        .expect(400);
    });

    it('lists slots starting at least 12 hours from now', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/mentors/${mentorId}/slots?duration=60`)
        .set(auth(tokens.mentee))
        .expect(200);

      const slots = res.body.data.slots as SlotBody[];
      expect(slots.length).toBeGreaterThan(0);
      expect(new Date(slots[0].startAt).getTime()).toBeGreaterThanOrEqual(
        Date.now() + 12 * HOUR_MS - 60_000,
      );
      bookedSlot = slots[0];
    });
  });

  describe('requesting', () => {
    it('rejects booking yourself', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/sessions')
        .set(auth(tokens.mentor))
        .send({
          mentorId,
          startAt: bookedSlot.startAt,
          durationMinutes: 60,
          topic: 'Self booking',
        })
        .expect(400);
    });

    it('rejects a start less than 12 hours away', async () => {
      const soon = new Date(
        Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + HOUR_MS,
      );
      await request(app.getHttpServer())
        .post('/api/v1/sessions')
        .set(auth(tokens.mentee))
        .send({
          mentorId,
          startAt: soon.toISOString(),
          durationMinutes: 30,
          topic: 'Too soon',
        })
        .expect(400);
    });

    it('lets only one of two simultaneous requests take a slot', async () => {
      const body = {
        mentorId,
        startAt: bookedSlot.startAt,
        durationMinutes: 60,
        topic: 'System design interview',
      };
      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/sessions')
          .set(auth(tokens.mentee))
          .send(body),
        request(app.getHttpServer())
          .post('/api/v1/sessions')
          .set(auth(tokens.mentee2))
          .send(body),
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const created = first.status === 201 ? first : second;
      expect(created.body.data).toMatchObject({
        status: SessionStatus.PENDING,
        startAt: bookedSlot.startAt,
        endAt: bookedSlot.endAt,
        mentor: { id: mentorId, userId: mentorUserId },
      });
      expect(created.body.data.mentee).not.toHaveProperty('email');
      sessionId = created.body.data.id;

      // Make sure the rest of the suite acts as the mentee who won.
      if (created === second) {
        [tokens.mentee, tokens.mentee2] = [tokens.mentee2, tokens.mentee];
      }
    });

    it('removes the slot and its buffer from the free slots', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/mentors/${mentorId}/slots?duration=30`)
        .set(auth(tokens.mentee2))
        .expect(200);

      const taken = new Date(bookedSlot.startAt).getTime();
      const starts = (res.body.data.slots as SlotBody[]).map((slot) =>
        new Date(slot.startAt).getTime(),
      );
      // 30 minutes before collides with the 15-minute buffer; so does the end.
      expect(starts).not.toContain(taken - 30 * 60_000);
      expect(starts).not.toContain(taken);
      expect(starts).not.toContain(taken + 60 * 60_000);
      expect(starts).toContain(taken + 90 * 60_000);
    });
  });

  describe('responding', () => {
    it('hides the session from non-participants', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/sessions/${sessionId}`)
        .set(auth(tokens.outsider))
        .expect(403);
    });

    it('lists the request for the mentor', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/sessions?role=mentor&status=PENDING')
        .set(auth(tokens.mentor))
        .expect(200);
      expect(res.body.data.map((s: { id: string }) => s.id)).toContain(
        sessionId,
      );
    });

    it('does not let the mentee confirm', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/sessions/${sessionId}/confirm`)
        .set(auth(tokens.mentee))
        .expect(403);
    });

    it('confirms the request and creates its meeting', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/sessions/${sessionId}/confirm`)
        .set(auth(tokens.mentor))
        .expect(200);

      expect(res.body.data.status).toBe(SessionStatus.CONFIRMED);
      const meeting = await prisma.meeting.findUniqueOrThrow({
        where: { id: res.body.data.meetingId },
      });
      expect(meeting).toMatchObject({
        participant1Id: mentorUserId,
        status: MeetingStatus.SCHEDULED,
        scheduledStartAt: new Date(bookedSlot.startAt),
      });
    });

    it('cannot confirm the same request twice', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/sessions/${sessionId}/confirm`)
        .set(auth(tokens.mentor))
        .expect(400);
    });

    it('lets the mentee cancel and cancels the meeting', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/sessions/${sessionId}/cancel`)
        .set(auth(tokens.mentee))
        .expect(200);

      expect(res.body.data).toMatchObject({
        status: SessionStatus.CANCELLED,
        cancelledById: menteeId,
      });
      const meeting = await prisma.meeting.findUniqueOrThrow({
        where: { id: res.body.data.meetingId },
      });
      expect(meeting.status).toBe(MeetingStatus.CANCELLED);
    });
  });

  describe('cutoff', () => {
    async function insertSession(status: SessionStatus, startsInMs: number) {
      const startAt = new Date(Date.now() + startsInMs);
      return prisma.mentorshipSession.create({
        data: {
          mentorProfileId: mentorId,
          menteeId,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          durationMinutes: 30,
          topic: 'Close to the start',
          status,
        },
      });
    }

    it('refuses to cancel within 2 hours of the start', async () => {
      const session = await insertSession(SessionStatus.CONFIRMED, HOUR_MS);
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/sessions/${session.id}/cancel`)
        .set(auth(tokens.mentee))
        .expect(400);
      expect(res.body.message).toContain('2 hours before');
    });

    it('expires unanswered requests within 2 hours of the start', async () => {
      const session = await insertSession(SessionStatus.PENDING, HOUR_MS);
      const res = await request(app.getHttpServer())
        .get(`/api/v1/sessions/${session.id}`)
        .set(auth(tokens.mentor))
        .expect(200);
      expect(res.body.data.status).toBe(SessionStatus.EXPIRED);
    });
  });
});
