import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MeetingStatus, SessionStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { MentorAvailabilityService } from '../mentor-availability/mentor-availability.service.js';
import { SessionsService } from './sessions.service.js';

describe('SessionsService', () => {
  let service: SessionsService;
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
    mentorProfile: { findUnique: ReturnType<typeof vi.fn> };
    meeting: {
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    mentorshipSession: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };
  let availability: {
    isOffered: ReturnType<typeof vi.fn>;
    findBlockedIntervals: ReturnType<typeof vi.fn>;
  };
  let mail: { sendSessionUpdateEmail: ReturnType<typeof vi.fn> };

  const mentorUserId = '11111111-1111-1111-1111-111111111111';
  const menteeId = '22222222-2222-2222-2222-222222222222';
  const outsiderId = '33333333-3333-3333-3333-333333333333';
  const mentorId = '44444444-4444-4444-4444-444444444444';
  const sessionId = '55555555-5555-5555-5555-555555555555';
  const meetingId = '66666666-6666-6666-6666-666666666666';

  const now = new Date('2026-12-07T10:00:00.000Z');
  const startAt = new Date('2026-12-10T14:00:00.000Z');
  const endAt = new Date('2026-12-10T15:00:00.000Z');

  const mentorUser = {
    id: mentorUserId,
    name: 'Sara Mentor',
    email: 'mentor@example.com',
    avatarUrl: null,
  };
  const mentee = {
    id: menteeId,
    name: 'Omar Mentee',
    email: 'mentee@example.com',
    avatarUrl: null,
  };

  function makeSession(overrides: Record<string, unknown> = {}) {
    return {
      id: sessionId,
      mentorProfileId: mentorId,
      menteeId,
      startAt,
      endAt,
      durationMinutes: 60,
      topic: 'System design',
      notes: null,
      status: SessionStatus.PENDING,
      cancelledById: null,
      cancelledAt: null,
      meetingId: null,
      createdAt: now,
      updatedAt: now,
      mentee,
      mentorProfile: {
        id: mentorId,
        headline: 'Staff Engineer',
        user: mentorUser,
      },
      ...overrides,
    };
  }

  const createDto = {
    mentorId,
    startAt: startAt.toISOString(),
    durationMinutes: 60 as const,
    topic: 'System design',
  };

  beforeEach(async () => {
    prisma = {
      $transaction: vi.fn(),
      $queryRaw: vi.fn().mockResolvedValue([]),
      mentorProfile: { findUnique: vi.fn() },
      meeting: {
        create: vi.fn().mockResolvedValue({ id: meetingId }),
        update: vi.fn(),
      },
      mentorshipSession: {
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    // Callback transactions run against the same mock; array ones resolve all.
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function' ? arg(prisma) : Promise.all(arg as unknown[]),
    );

    availability = {
      isOffered: vi.fn().mockResolvedValue(true),
      findBlockedIntervals: vi.fn().mockResolvedValue([]),
    };
    mail = { sendSessionUpdateEmail: vi.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: MentorAvailabilityService, useValue: availability },
        { provide: MailService, useValue: mail },
      ],
    }).compile();

    service = module.get(SessionsService);
  });

  describe('request', () => {
    beforeEach(() => {
      prisma.mentorProfile.findUnique.mockResolvedValue({
        userId: mentorUserId,
      });
      prisma.mentorshipSession.create.mockResolvedValue(makeSession());
    });

    it('creates a pending session, locks the mentor and emails them', async () => {
      const result = await service.request(menteeId, createDto, now);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.mentorshipSession.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mentorProfileId: mentorId,
            menteeId,
            startAt,
            endAt,
            durationMinutes: 60,
          }),
        }),
      );
      expect(mail.sendSessionUpdateEmail).toHaveBeenCalledWith(
        mentorUser.email,
        'New session request',
        expect.objectContaining({ topic: 'System design' }),
      );
      expect(result).toMatchObject({
        status: SessionStatus.PENDING,
        mentor: {
          id: mentorId,
          userId: mentorUserId,
          headline: 'Staff Engineer',
        },
        mentee: { id: menteeId, name: mentee.name },
        cancellableUntil: new Date('2026-12-10T12:00:00.000Z'),
      });
      expect(result.mentee).not.toHaveProperty('email');
    });

    it('rejects a start less than 12 hours away', async () => {
      await expect(
        service.request(
          menteeId,
          createDto,
          new Date('2026-12-10T03:00:00.000Z'),
        ),
      ).rejects.toThrow('at least 12 hours in advance');
    });

    it('rejects a start more than 60 days away', async () => {
      await expect(
        service.request(
          menteeId,
          { ...createDto, startAt: '2027-03-01T14:00:00.000Z' },
          now,
        ),
      ).rejects.toThrow('at most 60 days in advance');
    });

    it('rejects an unknown or inactive mentor', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue(null);
      await expect(service.request(menteeId, createDto, now)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects booking yourself', async () => {
      await expect(
        service.request(mentorUserId, createDto, now),
      ).rejects.toThrow('You cannot book a session with yourself');
    });

    it("rejects a time outside the mentor's availability", async () => {
      availability.isOffered.mockResolvedValue(false);
      await expect(service.request(menteeId, createDto, now)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a slot that overlaps a held session', async () => {
      availability.findBlockedIntervals.mockResolvedValue([
        {
          startAt: new Date('2026-12-10T13:45:00.000Z'),
          endAt: new Date('2026-12-10T14:45:00.000Z'),
        },
      ]);
      await expect(service.request(menteeId, createDto, now)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.mentorshipSession.create).not.toHaveBeenCalled();
    });

    it('still succeeds when the email fails', async () => {
      mail.sendSessionUpdateEmail.mockRejectedValue(new Error('SMTP down'));
      await expect(
        service.request(menteeId, createDto, now),
      ).resolves.toMatchObject({ id: sessionId });
    });
  });

  describe('list', () => {
    beforeEach(() => {
      prisma.mentorshipSession.findMany.mockResolvedValue([makeSession()]);
    });

    it('expires stale requests and completes ended sessions first', async () => {
      await service.list(menteeId, {}, now);

      expect(prisma.mentorshipSession.updateMany).toHaveBeenCalledWith({
        where: {
          status: SessionStatus.PENDING,
          startAt: { lte: new Date('2026-12-07T12:00:00.000Z') },
        },
        data: { status: SessionStatus.EXPIRED },
      });
      expect(prisma.mentorshipSession.updateMany).toHaveBeenCalledWith({
        where: { status: SessionStatus.CONFIRMED, endAt: { lte: now } },
        data: { status: SessionStatus.COMPLETED },
      });
    });

    it('returns sessions where the user is mentor or mentee by default', async () => {
      const result = await service.list(menteeId, {}, now);

      expect(prisma.mentorshipSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [{ mentorProfile: { userId: menteeId } }, { menteeId }],
          },
          orderBy: { startAt: 'asc' },
        }),
      );
      expect(result).toHaveLength(1);
    });

    it('filters by role and status', async () => {
      await service.list(
        mentorUserId,
        { role: 'mentor', status: SessionStatus.CONFIRMED },
        now,
      );

      expect(prisma.mentorshipSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            mentorProfile: { userId: mentorUserId },
            status: SessionStatus.CONFIRMED,
          },
        }),
      );
    });
  });

  describe('getOne', () => {
    it('returns the session to a participant', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      await expect(
        service.getOne(mentorUserId, sessionId, now),
      ).resolves.toMatchObject({ id: sessionId });
    });

    it('forbids non-participants', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      await expect(service.getOne(outsiderId, sessionId, now)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws when the session does not exist', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(null);
      await expect(service.getOne(menteeId, sessionId, now)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('confirm', () => {
    beforeEach(() => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      prisma.mentorshipSession.update.mockResolvedValue(
        makeSession({ status: SessionStatus.CONFIRMED, meetingId }),
      );
    });

    it('confirms, creates the meeting and emails the mentee', async () => {
      const result = await service.confirm(mentorUserId, sessionId, now);

      expect(prisma.mentorshipSession.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: sessionId,
          status: SessionStatus.PENDING,
          startAt: { gt: new Date('2026-12-07T12:00:00.000Z') },
        },
        data: { status: SessionStatus.CONFIRMED },
      });
      expect(prisma.meeting.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          participant1Id: mentorUserId,
          participant2Id: menteeId,
          scheduledStartAt: startAt,
          scheduledEndAt: endAt,
        }),
      });
      expect(prisma.mentorshipSession.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { meetingId } }),
      );
      expect(mail.sendSessionUpdateEmail).toHaveBeenCalledWith(
        mentee.email,
        'Session confirmed',
        expect.any(Object),
      );
      expect(result).toMatchObject({
        status: SessionStatus.CONFIRMED,
        meetingId,
      });
    });

    it('only lets the mentor confirm', async () => {
      await expect(service.confirm(menteeId, sessionId, now)).rejects.toThrow(
        'Only the mentor can confirm this session',
      );
    });

    it('only confirms pending requests', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(
        makeSession({ status: SessionStatus.EXPIRED }),
      );
      await expect(
        service.confirm(mentorUserId, sessionId, now),
      ).rejects.toThrow('Only pending requests can be confirmed');
    });

    it('reports a conflict when the request changed meanwhile', async () => {
      prisma.mentorshipSession.updateMany
        .mockResolvedValueOnce({ count: 0 }) // settle: expire
        .mockResolvedValueOnce({ count: 0 }) // settle: complete
        .mockResolvedValueOnce({ count: 0 }); // transition
      await expect(
        service.confirm(mentorUserId, sessionId, now),
      ).rejects.toThrow(ConflictException);
      expect(prisma.meeting.create).not.toHaveBeenCalled();
    });
  });

  describe('decline', () => {
    it('declines and emails the mentee', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      prisma.mentorshipSession.findUniqueOrThrow.mockResolvedValue(
        makeSession({ status: SessionStatus.DECLINED }),
      );

      const result = await service.decline(mentorUserId, sessionId, now);

      expect(prisma.mentorshipSession.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { status: SessionStatus.DECLINED } }),
      );
      expect(mail.sendSessionUpdateEmail).toHaveBeenCalledWith(
        mentee.email,
        'Session request declined',
        expect.any(Object),
      );
      expect(result.status).toBe(SessionStatus.DECLINED);
    });

    it('only lets the mentor decline', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      await expect(service.decline(menteeId, sessionId, now)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('cancel', () => {
    it('cancels a confirmed session, its meeting, and emails the other side', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(
        makeSession({ status: SessionStatus.CONFIRMED, meetingId }),
      );
      prisma.mentorshipSession.findUniqueOrThrow.mockResolvedValue(
        makeSession({
          status: SessionStatus.CANCELLED,
          meetingId,
          cancelledById: menteeId,
          cancelledAt: now,
        }),
      );

      const result = await service.cancel(menteeId, sessionId, now);

      expect(prisma.mentorshipSession.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: SessionStatus.CONFIRMED }),
          data: {
            status: SessionStatus.CANCELLED,
            cancelledById: menteeId,
            cancelledAt: now,
          },
        }),
      );
      expect(prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: meetingId },
        data: { status: MeetingStatus.CANCELLED },
      });
      expect(mail.sendSessionUpdateEmail).toHaveBeenCalledWith(
        mentorUser.email,
        'Session cancelled',
        expect.objectContaining({
          message: `${mentee.name} has cancelled this session.`,
        }),
      );
      expect(result.status).toBe(SessionStatus.CANCELLED);
    });

    it('rejects cancelling within 2 hours of the start', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(
        makeSession({ status: SessionStatus.CONFIRMED }),
      );
      await expect(
        service.cancel(
          menteeId,
          sessionId,
          new Date('2026-12-10T12:30:00.000Z'),
        ),
      ).rejects.toThrow('up to 2 hours before they start');
    });

    it('rejects cancelling a session that is already over', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(
        makeSession({ status: SessionStatus.DECLINED }),
      );
      await expect(service.cancel(menteeId, sessionId, now)).rejects.toThrow(
        'Only pending or confirmed sessions can be cancelled',
      );
    });

    it('forbids non-participants', async () => {
      prisma.mentorshipSession.findUnique.mockResolvedValue(makeSession());
      await expect(service.cancel(outsiderId, sessionId, now)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });
});
