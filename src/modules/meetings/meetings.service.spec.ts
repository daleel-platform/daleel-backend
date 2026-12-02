import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MeetingStatus } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LiveKitService } from './livekit.service.js';
import {
  AD_HOC_TOKEN_TTL_SECONDS,
  MEETING_EARLY_JOIN_MINUTES,
  MEETING_LATE_GRACE_MINUTES,
  MEETING_MAX_PARTICIPANTS,
} from './meetings.constants.js';
import { MeetingsService } from './meetings.service.js';

describe('MeetingsService', () => {
  let service: MeetingsService;
  let prisma: {
    user: {
      findMany: ReturnType<typeof vi.fn>;
    };
    meeting: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let livekitService: {
    ensureRoom: ReturnType<typeof vi.fn>;
    createParticipantToken: ReturnType<typeof vi.fn>;
    verifyWebhook: ReturnType<typeof vi.fn>;
    getClientUrl: ReturnType<typeof vi.fn>;
  };

  const user1Id = '11111111-1111-1111-1111-111111111111';
  const user2Id = '22222222-2222-2222-2222-222222222222';
  const outsiderId = '33333333-3333-3333-3333-333333333333';
  const meetingId = '44444444-4444-4444-4444-444444444444';

  const participant1 = { id: user1Id, name: 'Mentor One', avatarUrl: null };
  const participant2 = { id: user2Id, name: 'Mentee Two', avatarUrl: null };

  const scheduledStart = new Date('2026-12-10T14:00:00.000Z');
  const scheduledEnd = new Date('2026-12-10T15:00:00.000Z');

  function makeMeeting(overrides: Record<string, unknown> = {}) {
    return {
      id: meetingId,
      roomName: 'meeting-room-uuid',
      participant1Id: user1Id,
      participant2Id: user2Id,
      participant1,
      participant2,
      status: MeetingStatus.SCHEDULED,
      scheduledStartAt: scheduledStart,
      scheduledEndAt: scheduledEnd,
      startedAt: null,
      endedAt: null,
      createdAt: new Date('2026-12-10T10:00:00.000Z'),
      updatedAt: new Date('2026-12-10T10:00:00.000Z'),
      ...overrides,
    };
  }

  beforeEach(async () => {
    prisma = {
      user: {
        findMany: vi.fn(),
      },
      meeting: {
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
    };

    livekitService = {
      ensureRoom: vi.fn().mockResolvedValue(undefined),
      createParticipantToken: vi.fn().mockResolvedValue('signed-livekit-jwt'),
      verifyWebhook: vi.fn(),
      getClientUrl: vi.fn().mockReturnValue('ws://localhost:7880'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MeetingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: LiveKitService, useValue: livekitService },
      ],
    }).compile();

    service = module.get<MeetingsService>(MeetingsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('createMeeting', () => {
    it('rejects creating a meeting with yourself', async () => {
      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user1Id,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects partial schedule timestamps when only start or end is provided', async () => {
      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user2Id,
          scheduledStartAt: scheduledStart,
          scheduledEndAt: null,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user2Id,
          scheduledStartAt: null,
          scheduledEndAt: scheduledEnd,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects schedules where scheduledEndAt is not after scheduledStartAt', async () => {
      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user2Id,
          scheduledStartAt: scheduledStart,
          scheduledEndAt: scheduledStart,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user2Id,
          scheduledStartAt: scheduledEnd,
          scheduledEndAt: scheduledStart,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when either participant does not exist', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: user1Id }]);

      await expect(
        service.createMeeting({
          participant1Id: user1Id,
          participant2Id: user2Id,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('creates an ad-hoc meeting with a unique meeting- roomName', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: user1Id },
        { id: user2Id },
      ]);
      const created = makeMeeting({
        scheduledStartAt: null,
        scheduledEndAt: null,
      });
      prisma.meeting.create.mockResolvedValue(created);

      const result = await service.createMeeting({
        participant1Id: user1Id,
        participant2Id: user2Id,
      });

      expect(result).toEqual(created);
      const createArg = prisma.meeting.create.mock.calls[0][0];
      expect(createArg.data.roomName).toMatch(/^meeting-[0-9a-f-]{36}$/i);
      expect(createArg.data.participant1Id).toBe(user1Id);
      expect(createArg.data.participant2Id).toBe(user2Id);
      expect(createArg.data.scheduledStartAt).toBeNull();
      expect(createArg.data.scheduledEndAt).toBeNull();
    });

    it('creates a scheduled meeting when valid start and end are provided', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: user1Id },
        { id: user2Id },
      ]);
      const created = makeMeeting();
      prisma.meeting.create.mockResolvedValue(created);

      const result = await service.createMeeting({
        participant1Id: user1Id,
        participant2Id: user2Id,
        scheduledStartAt: scheduledStart,
        scheduledEndAt: scheduledEnd,
      });

      expect(result).toEqual(created);
      const createArg = prisma.meeting.create.mock.calls[0][0];
      expect(createArg.data.scheduledStartAt).toEqual(scheduledStart);
      expect(createArg.data.scheduledEndAt).toEqual(scheduledEnd);
    });
  });

  describe('listMeetingsForUser', () => {
    it('lists meetings for a participant ordered by createdAt desc', async () => {
      const meetings = [makeMeeting()];
      prisma.meeting.findMany.mockResolvedValue(meetings);

      const result = await service.listMeetingsForUser(user1Id);

      expect(result).toEqual(meetings);
      expect(prisma.meeting.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [{ participant1Id: user1Id }, { participant2Id: user1Id }],
          },
          orderBy: { createdAt: 'desc' },
        }),
      );
    });
  });

  describe('getMeetingForUser', () => {
    it('throws NotFoundException when meeting does not exist', async () => {
      prisma.meeting.findUnique.mockResolvedValue(null);

      await expect(
        service.getMeetingForUser(meetingId, user1Id),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when caller is not a participant', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());

      await expect(
        service.getMeetingForUser(meetingId, outsiderId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns meeting details for either participant', async () => {
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      expect(await service.getMeetingForUser(meetingId, user1Id)).toEqual(
        meeting,
      );
      expect(await service.getMeetingForUser(meetingId, user2Id)).toEqual(
        meeting,
      );
    });
  });

  describe('joinMeeting', () => {
    it('throws NotFoundException when meeting is missing', async () => {
      prisma.meeting.findUnique.mockResolvedValue(null);

      await expect(service.joinMeeting(meetingId, user1Id)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException for non-participants', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());

      await expect(service.joinMeeting(meetingId, outsiderId)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws BadRequestException when meeting is cancelled', async () => {
      prisma.meeting.findUnique.mockResolvedValue(
        makeMeeting({ status: MeetingStatus.CANCELLED }),
      );

      await expect(service.joinMeeting(meetingId, user1Id)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects joining 31 minutes before scheduledStartAt', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(
        new Date(
          scheduledStart.getTime() - (MEETING_EARLY_JOIN_MINUTES + 1) * 60_000,
        ),
      );
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());

      await expect(service.joinMeeting(meetingId, user1Id)).rejects.toThrow(
        BadRequestException,
      );
      expect(livekitService.ensureRoom).not.toHaveBeenCalled();
    });

    it('allows joining exactly 30 minutes before scheduledStartAt', async () => {
      vi.useFakeTimers();
      const now = new Date(
        scheduledStart.getTime() - MEETING_EARLY_JOIN_MINUTES * 60_000,
      );
      vi.setSystemTime(now);
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      const result = await service.joinMeeting(meetingId, user1Id);

      const expectedTtl = Math.floor(
        (scheduledEnd.getTime() +
          MEETING_LATE_GRACE_MINUTES * 60_000 -
          now.getTime()) /
          1000,
      );
      expect(livekitService.ensureRoom).toHaveBeenCalledWith(
        meeting.roomName,
        MEETING_MAX_PARTICIPANTS,
      );
      expect(livekitService.createParticipantToken).toHaveBeenCalledWith({
        roomName: meeting.roomName,
        identity: user1Id,
        name: participant1.name,
        ttlSeconds: expectedTtl,
      });
      expect(result).toEqual({
        token: 'signed-livekit-jwt',
        livekitUrl: 'ws://localhost:7880',
        roomName: meeting.roomName,
        meeting,
      });
    });

    it('allows joining on-time during the scheduled window', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-10T14:15:00.000Z'));
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      const result = await service.joinMeeting(meetingId, user2Id);

      expect(livekitService.createParticipantToken).toHaveBeenCalledWith({
        roomName: meeting.roomName,
        identity: user2Id,
        name: participant2.name,
        ttlSeconds: 105 * 60,
      });
      expect(result.token).toBe('signed-livekit-jwt');
    });

    it('allows joining 30 seconds before join window expiry with exact remaining TTL', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(
        new Date(
          scheduledEnd.getTime() + MEETING_LATE_GRACE_MINUTES * 60_000 - 30_000,
        ),
      );
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      await service.joinMeeting(meetingId, user1Id);

      expect(livekitService.createParticipantToken).toHaveBeenCalledWith({
        roomName: meeting.roomName,
        identity: user1Id,
        name: participant1.name,
        ttlSeconds: 30,
      });
    });

    it('allows joining exactly 60 minutes after scheduledEndAt with 1-second clamped minimum TTL', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(
        new Date(scheduledEnd.getTime() + MEETING_LATE_GRACE_MINUTES * 60_000),
      );
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      await service.joinMeeting(meetingId, user1Id);

      expect(livekitService.createParticipantToken).toHaveBeenCalledWith({
        roomName: meeting.roomName,
        identity: user1Id,
        name: participant1.name,
        ttlSeconds: 1,
      });
    });

    it('rejects joining 61 minutes after scheduledEndAt', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(
        new Date(
          scheduledEnd.getTime() + (MEETING_LATE_GRACE_MINUTES + 1) * 60_000,
        ),
      );
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());

      await expect(service.joinMeeting(meetingId, user1Id)).rejects.toThrow(
        BadRequestException,
      );
      expect(livekitService.ensureRoom).not.toHaveBeenCalled();
    });

    it('allows joining ad-hoc meetings anytime with 4h token TTL', async () => {
      const meeting = makeMeeting({
        scheduledStartAt: null,
        scheduledEndAt: null,
      });
      prisma.meeting.findUnique.mockResolvedValue(meeting);

      await service.joinMeeting(meetingId, user1Id);

      expect(livekitService.ensureRoom).toHaveBeenCalledWith(
        meeting.roomName,
        MEETING_MAX_PARTICIPANTS,
      );
      expect(livekitService.createParticipantToken).toHaveBeenCalledWith({
        roomName: meeting.roomName,
        identity: user1Id,
        name: participant1.name,
        ttlSeconds: AD_HOC_TOKEN_TTL_SECONDS,
      });
    });
  });

  describe('handleWebhook', () => {
    it('throws UnauthorizedException when rawBody or authHeader is missing', async () => {
      await expect(
        service.handleWebhook(undefined, 'Bearer token'),
      ).rejects.toThrow(UnauthorizedException);
      await expect(service.handleWebhook('{}', undefined)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.handleWebhook('', 'Bearer token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException when signature verification fails', async () => {
      livekitService.verifyWebhook.mockRejectedValue(new Error('bad sig'));

      await expect(
        service.handleWebhook('{"event":"room_started"}', 'invalid-jwt'),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('ignores unknown rooms gracefully', async () => {
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'room_started',
        room: { name: 'meeting-unknown' },
      });
      prisma.meeting.findUnique.mockResolvedValue(null);

      await expect(
        service.handleWebhook('{"event":"room_started"}', 'valid-jwt'),
      ).resolves.toEqual({ received: true });
      expect(prisma.meeting.update).not.toHaveBeenCalled();
    });

    it('sets status ACTIVE and sets startedAt only on first room_started', async () => {
      vi.useFakeTimers();
      const firstStart = new Date('2026-12-10T14:00:00.000Z');
      vi.setSystemTime(firstStart);

      const meeting = makeMeeting({ startedAt: null });
      prisma.meeting.findUnique.mockResolvedValue(meeting);
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'room_started',
        room: { name: meeting.roomName },
      });

      await service.handleWebhook('{"event":"room_started"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: meeting.id },
        data: {
          status: MeetingStatus.ACTIVE,
          startedAt: firstStart,
        },
      });

      prisma.meeting.update.mockClear();
      const secondStart = new Date('2026-12-10T14:20:00.000Z');
      vi.setSystemTime(secondStart);
      prisma.meeting.findUnique.mockResolvedValue(
        makeMeeting({ startedAt: firstStart }),
      );

      await service.handleWebhook('{"event":"room_started"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: meeting.id },
        data: {
          status: MeetingStatus.ACTIVE,
        },
      });
    });

    it('updates endedAt and resets status to SCHEDULED on room_finished when within join window', async () => {
      vi.useFakeTimers();
      const finishTime = new Date('2026-12-10T14:30:00.000Z');
      vi.setSystemTime(finishTime);

      const meeting = makeMeeting({ status: MeetingStatus.ACTIVE });
      prisma.meeting.findUnique.mockResolvedValue(meeting);
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'room_finished',
        room: { name: meeting.roomName },
      });

      await service.handleWebhook('{"event":"room_finished"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: meeting.id },
        data: {
          endedAt: finishTime,
          status: MeetingStatus.SCHEDULED,
        },
      });
    });

    it('updates endedAt on room_finished for ad-hoc meetings and resets status to SCHEDULED', async () => {
      vi.useFakeTimers();
      const finishTime = new Date('2026-12-10T18:00:00.000Z');
      vi.setSystemTime(finishTime);

      const meeting = makeMeeting({
        status: MeetingStatus.ACTIVE,
        scheduledStartAt: null,
        scheduledEndAt: null,
      });
      prisma.meeting.findUnique.mockResolvedValue(meeting);
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'room_finished',
        room: { name: meeting.roomName },
      });

      await service.handleWebhook('{"event":"room_finished"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: meeting.id },
        data: {
          endedAt: finishTime,
          status: MeetingStatus.SCHEDULED,
        },
      });
    });

    it('updates endedAt without resetting status on room_finished when past join window or cancelled', async () => {
      vi.useFakeTimers();
      const pastWindow = new Date(
        scheduledEnd.getTime() + (MEETING_LATE_GRACE_MINUTES + 5) * 60_000,
      );
      vi.setSystemTime(pastWindow);

      const expiredMeeting = makeMeeting({ status: MeetingStatus.ACTIVE });
      prisma.meeting.findUnique.mockResolvedValue(expiredMeeting);
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'room_finished',
        room: { name: expiredMeeting.roomName },
      });

      await service.handleWebhook('{"event":"room_finished"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: expiredMeeting.id },
        data: {
          endedAt: pastWindow,
        },
      });

      prisma.meeting.update.mockClear();
      vi.setSystemTime(new Date('2026-12-10T14:30:00.000Z'));
      const cancelledMeeting = makeMeeting({ status: MeetingStatus.CANCELLED });
      prisma.meeting.findUnique.mockResolvedValue(cancelledMeeting);

      await service.handleWebhook('{"event":"room_finished"}', 'valid-jwt');

      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: cancelledMeeting.id },
        data: {
          endedAt: new Date('2026-12-10T14:30:00.000Z'),
        },
      });
    });

    it('ignores unrelated webhook event types gracefully', async () => {
      const meeting = makeMeeting();
      prisma.meeting.findUnique.mockResolvedValue(meeting);
      livekitService.verifyWebhook.mockResolvedValue({
        event: 'participant_joined',
        room: { name: meeting.roomName },
      });

      await expect(
        service.handleWebhook('{"event":"participant_joined"}', 'valid-jwt'),
      ).resolves.toEqual({ received: true });
      expect(prisma.meeting.update).not.toHaveBeenCalled();
    });
  });
});
