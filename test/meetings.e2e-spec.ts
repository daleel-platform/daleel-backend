import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { MeetingStatus } from '@prisma/client';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import { createHash } from 'node:crypto';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor.js';
import { LiveKitService } from '../src/modules/meetings/livekit.service.js';
import { AD_HOC_TOKEN_TTL_SECONDS } from '../src/modules/meetings/meetings.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

async function signWebhookPayload(
  payload: Record<string, unknown>,
  apiKey: string,
  apiSecret: string,
): Promise<{ rawBody: string; authHeader: string }> {
  const rawBody = JSON.stringify(payload);
  const sha256 = createHash('sha256').update(rawBody, 'utf8').digest('base64');
  const token = new AccessToken(apiKey, apiSecret);
  token.sha256 = sha256;
  const authHeader = await token.toJwt();
  return { rawBody, authHeader };
}

describe('Meetings (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let livekitService: LiveKitService;
  let tokenVerifier: TokenVerifier;
  let jwtSecret: string;
  let livekitApiKey: string;
  let livekitApiSecret: string;
  let livekitUrl: string;
  let ensureRoomSpy: ReturnType<typeof vi.spyOn>;

  let user1Id: string;
  let user2Id: string;
  let user3Id: string;

  let user1Token: string;
  let user2Token: string;
  let user3Token: string;

  let adHocMeetingId: string;
  let adHocRoomName: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    app.useBodyParser('json', {
      type: ['application/json', 'application/webhook+json'],
    });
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
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseInterceptor());

    await app.init();

    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);
    livekitService = app.get(LiveKitService);
    const configService = app.get(ConfigService);

    jwtSecret = configService.getOrThrow<string>('JWT_SECRET');
    livekitUrl = configService.getOrThrow<string>('LIVEKIT_URL');
    livekitApiKey = configService.getOrThrow<string>('LIVEKIT_API_KEY');
    livekitApiSecret = configService.getOrThrow<string>('LIVEKIT_API_SECRET');

    tokenVerifier = new TokenVerifier(livekitApiKey, livekitApiSecret);
    ensureRoomSpy = vi
      .spyOn(livekitService, 'ensureRoom')
      .mockResolvedValue(undefined);

    await prisma.user.deleteMany({
      where: { email: { contains: 'meetings-e2e' } },
    });

    const u1 = await prisma.user.create({
      data: {
        email: 'meetings-e2e-u1@example.com',
        name: 'Meeting Mentor',
        passwordHash: 'hash1',
      },
    });
    user1Id = u1.id;

    const u2 = await prisma.user.create({
      data: {
        email: 'meetings-e2e-u2@example.com',
        name: 'Meeting Mentee',
        passwordHash: 'hash2',
      },
    });
    user2Id = u2.id;

    const u3 = await prisma.user.create({
      data: {
        email: 'meetings-e2e-u3@example.com',
        name: 'Meeting Outsider',
        passwordHash: 'hash3',
      },
    });
    user3Id = u3.id;

    user1Token = await jwtService.signAsync(
      { sub: user1Id },
      { secret: jwtSecret, expiresIn: 900 },
    );
    user2Token = await jwtService.signAsync(
      { sub: user2Id },
      { secret: jwtSecret, expiresIn: 900 },
    );
    user3Token = await jwtService.signAsync(
      { sub: user3Id },
      { secret: jwtSecret, expiresIn: 900 },
    );
  });

  beforeEach(() => {
    ensureRoomSpy.mockClear();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: { email: { contains: 'meetings-e2e' } },
      });
    }
    if (app) {
      await app.close();
    }
  });

  describe('POST /api/v1/meetings', () => {
    it('rejects unauthenticated requests', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .send({ participantId: user2Id })
        .expect(401);
    });

    it('rejects creating a meeting with yourself', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ participantId: user1Id })
        .expect(400);

      expect(res.body.success).toBe(false);
    });

    it('rejects partial or inverted schedule timestamps', async () => {
      const now = Date.now();
      const start = new Date(now + 60 * 60_000).toISOString();
      const endBeforeStart = new Date(now + 30 * 60_000).toISOString();

      await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ participantId: user2Id, scheduledStartAt: start })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          participantId: user2Id,
          scheduledStartAt: start,
          scheduledEndAt: endBeforeStart,
        })
        .expect(400);
    });

    it('rejects non-existent participant with 404', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ participantId: '00000000-0000-4000-8000-000000000000' })
        .expect(404);
    });

    it('creates an ad-hoc meeting between two users', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ participantId: user2Id })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        participant1Id: user1Id,
        participant2Id: user2Id,
        status: MeetingStatus.SCHEDULED,
        scheduledStartAt: null,
        scheduledEndAt: null,
        startedAt: null,
        endedAt: null,
        participant1: {
          id: user1Id,
          name: 'Meeting Mentor',
          avatarUrl: null,
        },
        participant2: {
          id: user2Id,
          name: 'Meeting Mentee',
          avatarUrl: null,
        },
      });
      expect(res.body.data.roomName).toMatch(/^meeting-/);

      adHocMeetingId = res.body.data.id;
      adHocRoomName = res.body.data.roomName;
    });
  });

  describe('GET /api/v1/meetings & GET /api/v1/meetings/:id', () => {
    it('lists meetings for participants and excludes non-participants', async () => {
      const res1 = await request(app.getHttpServer())
        .get('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(200);

      expect(
        res1.body.data.some((m: { id: string }) => m.id === adHocMeetingId),
      ).toBe(true);

      const res2 = await request(app.getHttpServer())
        .get('/api/v1/meetings')
        .set('Authorization', `Bearer ${user2Token}`)
        .expect(200);

      expect(
        res2.body.data.some((m: { id: string }) => m.id === adHocMeetingId),
      ).toBe(true);

      const res3 = await request(app.getHttpServer())
        .get('/api/v1/meetings')
        .set('Authorization', `Bearer ${user3Token}`)
        .expect(200);

      expect(res3.body.data).toEqual([]);
    });

    it('enforces UUID validation, 404, and 403 participant access on GET /meetings/:id', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/meetings/not-a-uuid')
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/meetings/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(404);

      await request(app.getHttpServer())
        .get(`/api/v1/meetings/${adHocMeetingId}`)
        .set('Authorization', `Bearer ${user3Token}`)
        .expect(403);

      const res = await request(app.getHttpServer())
        .get(`/api/v1/meetings/${adHocMeetingId}`)
        .set('Authorization', `Bearer ${user2Token}`)
        .expect(200);

      expect(res.body.data.id).toBe(adHocMeetingId);
    });
  });

  describe('POST /api/v1/meetings/:id/join', () => {
    it('rejects non-participants with 403', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${adHocMeetingId}/join`)
        .set('Authorization', `Bearer ${user3Token}`)
        .expect(403);
    });

    it('mints a real scoped LiveKit JWT for an ad-hoc meeting', async () => {
      const beforeJoinSec = Math.floor(Date.now() / 1000);
      const res = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${adHocMeetingId}/join`)
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(200);

      expect(ensureRoomSpy).toHaveBeenCalledWith(adHocRoomName, 2);
      expect(res.body.data.livekitUrl).toBe(livekitUrl);
      expect(res.body.data.roomName).toBe(adHocRoomName);
      expect(res.body.data.meeting.id).toBe(adHocMeetingId);

      const claims = await tokenVerifier.verify(res.body.data.token);
      expect(claims.sub).toBe(user1Id);
      expect(claims.name).toBe('Meeting Mentor');
      expect(claims.video).toMatchObject({
        roomJoin: true,
        room: adHocRoomName,
        canPublish: true,
        canSubscribe: true,
        canPublishSources: ['microphone', 'screen_share', 'screen_share_audio'],
      });
      expect(claims.exp).toBeGreaterThanOrEqual(
        beforeJoinSec + AD_HOC_TOKEN_TTL_SECONDS - 10,
      );
      expect(claims.exp).toBeLessThanOrEqual(
        beforeJoinSec + AD_HOC_TOKEN_TTL_SECONDS + 10,
      );
    });

    it('enforces join time windows and cancelled status on scheduled meetings', async () => {
      const now = Date.now();

      // Too early: starts in 45 minutes (window opens at -30m)
      const tooEarlyRes = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          participantId: user2Id,
          scheduledStartAt: new Date(now + 45 * 60_000).toISOString(),
          scheduledEndAt: new Date(now + 105 * 60_000).toISOString(),
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${tooEarlyRes.body.data.id}/join`)
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(400);

      // Early-join allowed: starts in 20 minutes
      const earlyRes = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          participantId: user2Id,
          scheduledStartAt: new Date(now + 20 * 60_000).toISOString(),
          scheduledEndAt: new Date(now + 80 * 60_000).toISOString(),
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${earlyRes.body.data.id}/join`)
        .set('Authorization', `Bearer ${user2Token}`)
        .expect(200);

      // Overtime grace allowed: ended 45 minutes ago (grace is +60m)
      const graceRes = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          participantId: user2Id,
          scheduledStartAt: new Date(now - 105 * 60_000).toISOString(),
          scheduledEndAt: new Date(now - 45 * 60_000).toISOString(),
        })
        .expect(201);

      const graceJoin = await request(app.getHttpServer())
        .post(`/api/v1/meetings/${graceRes.body.data.id}/join`)
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(200);

      const graceClaims = await tokenVerifier.verify(graceJoin.body.data.token);
      expect(graceClaims.sub).toBe(user1Id);

      // Expired: ended 65 minutes ago
      const expiredRes = await request(app.getHttpServer())
        .post('/api/v1/meetings')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          participantId: user2Id,
          scheduledStartAt: new Date(now - 125 * 60_000).toISOString(),
          scheduledEndAt: new Date(now - 65 * 60_000).toISOString(),
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${expiredRes.body.data.id}/join`)
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(400);

      // Cancelled meeting rejected
      const cancelledMeeting = await prisma.meeting.create({
        data: {
          roomName: `meeting-cancelled-${Date.now()}`,
          participant1Id: user1Id,
          participant2Id: user2Id,
          status: MeetingStatus.CANCELLED,
        },
      });

      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${cancelledMeeting.id}/join`)
        .set('Authorization', `Bearer ${user1Token}`)
        .expect(400);
    });
  });

  describe('POST /api/v1/meetings/webhook', () => {
    it('rejects missing or invalid webhook signatures', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .send(
          JSON.stringify({
            event: 'room_started',
            room: { name: adHocRoomName },
          }),
        )
        .expect(401);

      const { rawBody, authHeader } = await signWebhookPayload(
        { event: 'room_started', room: { name: adHocRoomName } },
        livekitApiKey,
        'wrong-secret-that-must-fail-verification-32',
      );

      await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', authHeader)
        .send(rawBody)
        .expect(401);
    });

    it('processes room_started and room_finished with application/webhook+json and keeps ad-hoc meeting rejoinable', async () => {
      const startPayload = await signWebhookPayload(
        { event: 'room_started', room: { name: adHocRoomName } },
        livekitApiKey,
        livekitApiSecret,
      );

      const startRes = await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', startPayload.authHeader)
        .send(startPayload.rawBody)
        .expect(200);

      expect(startRes.body.data).toEqual({ received: true });

      const afterFirstStart = await prisma.meeting.findUniqueOrThrow({
        where: { id: adHocMeetingId },
      });
      expect(afterFirstStart.status).toBe(MeetingStatus.ACTIVE);
      expect(afterFirstStart.startedAt).toBeInstanceOf(Date);
      const originalStartedAt = afterFirstStart.startedAt!;

      // Second room_started preserves original startedAt
      const secondStartPayload = await signWebhookPayload(
        { event: 'room_started', room: { name: adHocRoomName } },
        livekitApiKey,
        livekitApiSecret,
      );

      await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', secondStartPayload.authHeader)
        .send(secondStartPayload.rawBody)
        .expect(200);

      const afterSecondStart = await prisma.meeting.findUniqueOrThrow({
        where: { id: adHocMeetingId },
      });
      expect(afterSecondStart.startedAt?.getTime()).toBe(
        originalStartedAt.getTime(),
      );

      // room_finished sets endedAt and resets status to SCHEDULED so participants can rejoin
      const finishPayload = await signWebhookPayload(
        { event: 'room_finished', room: { name: adHocRoomName } },
        livekitApiKey,
        livekitApiSecret,
      );

      await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', finishPayload.authHeader)
        .send(finishPayload.rawBody)
        .expect(200);

      const afterFinish = await prisma.meeting.findUniqueOrThrow({
        where: { id: adHocMeetingId },
      });
      expect(afterFinish.status).toBe(MeetingStatus.SCHEDULED);
      expect(afterFinish.endedAt).toBeInstanceOf(Date);

      // Participant can still rejoin after room_finished
      await request(app.getHttpServer())
        .post(`/api/v1/meetings/${adHocMeetingId}/join`)
        .set('Authorization', `Bearer ${user2Token}`)
        .expect(200);

      // Unknown room is acknowledged gracefully
      const unknownPayload = await signWebhookPayload(
        { event: 'room_started', room: { name: 'meeting-does-not-exist' } },
        livekitApiKey,
        livekitApiSecret,
      );

      await request(app.getHttpServer())
        .post('/api/v1/meetings/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', unknownPayload.authHeader)
        .send(unknownPayload.rawBody)
        .expect(200);
    });
  });
});
