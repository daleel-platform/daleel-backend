import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SessionStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MentorAvailabilityService } from './mentor-availability.service.js';

describe('MentorAvailabilityService', () => {
  let service: MentorAvailabilityService;
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    mentorProfile: {
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    mentorAvailability: {
      deleteMany: ReturnType<typeof vi.fn>;
      createMany: ReturnType<typeof vi.fn>;
    };
    mentorshipSession: { findMany: ReturnType<typeof vi.fn> };
  };

  const userId = '11111111-1111-1111-1111-111111111111';
  const mentorId = '22222222-2222-2222-2222-222222222222';

  // Thursday 16:00–18:00 in Cairo (UTC+2 in December) is 14:00–16:00 UTC.
  const cairoThursday = {
    timezone: 'Africa/Cairo',
    availability: [{ dayOfWeek: 4, startMinute: 16 * 60, endMinute: 18 * 60 }],
  };
  const now = new Date('2026-12-07T00:00:00.000Z');
  const thursdayRange = {
    from: '2026-12-10T00:00:00.000Z',
    to: '2026-12-11T00:00:00.000Z',
  };

  function slotStarts(result: { slots: { startAt: Date }[] }): string[] {
    return result.slots.map((slot) => slot.startAt.toISOString());
  }

  beforeEach(async () => {
    prisma = {
      $transaction: vi.fn().mockResolvedValue([]),
      mentorProfile: { findUnique: vi.fn(), update: vi.fn() },
      mentorAvailability: { deleteMany: vi.fn(), createMany: vi.fn() },
      mentorshipSession: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MentorAvailabilityService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(MentorAvailabilityService);
  });

  describe('getOwn', () => {
    it('returns windows as sorted HH:mm times', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue({
        timezone: 'Africa/Cairo',
        availability: [
          { dayOfWeek: 3, startMinute: 600, endMinute: 1440 },
          { dayOfWeek: 1, startMinute: 540, endMinute: 1020 },
        ],
      });

      await expect(service.getOwn(userId)).resolves.toEqual({
        timezone: 'Africa/Cairo',
        windows: [
          { dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
          { dayOfWeek: 3, startTime: '10:00', endTime: '24:00' },
        ],
      });
    });

    it('throws when the user is not a mentor', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue(null);
      await expect(service.getOwn(userId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('replaceOwn', () => {
    const windows = [{ dayOfWeek: 1, startTime: '09:00', endTime: '12:00' }];

    it('replaces the timezone and windows in one transaction', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue({ id: mentorId });

      const result = await service.replaceOwn(userId, {
        timezone: 'Africa/Cairo',
        windows,
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.mentorAvailability.createMany).toHaveBeenCalledWith({
        data: [
          {
            dayOfWeek: 1,
            startMinute: 540,
            endMinute: 720,
            mentorProfileId: mentorId,
          },
        ],
      });
      expect(result).toEqual({ timezone: 'Africa/Cairo', windows });
    });

    it('rejects an unknown timezone', async () => {
      await expect(
        service.replaceOwn(userId, { timezone: 'Nowhere/City', windows }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a window that ends before it starts', async () => {
      await expect(
        service.replaceOwn(userId, {
          timezone: 'UTC',
          windows: [{ dayOfWeek: 1, startTime: '12:00', endTime: '09:00' }],
        }),
      ).rejects.toThrow('Each window must end after it starts');
    });

    it('rejects overlapping windows on the same day', async () => {
      await expect(
        service.replaceOwn(userId, {
          timezone: 'UTC',
          windows: [
            { dayOfWeek: 1, startTime: '09:00', endTime: '12:00' },
            { dayOfWeek: 1, startTime: '11:00', endTime: '13:00' },
          ],
        }),
      ).rejects.toThrow('Windows on the same day cannot overlap');
    });

    it('throws when the user is not a mentor', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue(null);
      await expect(
        service.replaceOwn(userId, { timezone: 'UTC', windows }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getSlots', () => {
    beforeEach(() => {
      prisma.mentorProfile.findUnique.mockResolvedValue(cairoThursday);
    });

    it('returns 30-minute-step slots inside the window, in UTC', async () => {
      const result = await service.getSlots(
        mentorId,
        { duration: 60, ...thursdayRange },
        now,
      );

      expect(result.timezone).toBe('Africa/Cairo');
      expect(slotStarts(result)).toEqual([
        '2026-12-10T14:00:00.000Z',
        '2026-12-10T14:30:00.000Z',
        '2026-12-10T15:00:00.000Z',
      ]);
      expect(result.slots[0].endAt).toEqual(
        new Date('2026-12-10T15:00:00.000Z'),
      );
    });

    it('skips slots within the buffer of pending or confirmed sessions', async () => {
      prisma.mentorshipSession.findMany.mockResolvedValue([
        {
          startAt: new Date('2026-12-10T14:00:00.000Z'),
          endAt: new Date('2026-12-10T14:30:00.000Z'),
        },
      ]);

      const result = await service.getSlots(
        mentorId,
        { duration: 60, ...thursdayRange },
        now,
      );

      expect(slotStarts(result)).toEqual(['2026-12-10T15:00:00.000Z']);
      expect(prisma.mentorshipSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: [SessionStatus.PENDING, SessionStatus.CONFIRMED] },
          }),
        }),
      );
    });

    it('skips slots starting within the minimum notice', async () => {
      const result = await service.getSlots(
        mentorId,
        { duration: 60, ...thursdayRange },
        new Date('2026-12-10T03:00:00.000Z'),
      );

      expect(slotStarts(result)).toEqual(['2026-12-10T15:00:00.000Z']);
    });

    it('rejects a range longer than 31 days', async () => {
      await expect(
        service.getSlots(
          mentorId,
          {
            duration: 30,
            from: '2026-12-10T00:00:00.000Z',
            to: '2027-01-20T00:00:00.000Z',
          },
          now,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a range that ends before it starts', async () => {
      await expect(
        service.getSlots(
          mentorId,
          { duration: 30, from: thursdayRange.to, to: thursdayRange.from },
          now,
        ),
      ).rejects.toThrow('to must be after from');
    });

    it('throws for an unknown or inactive mentor', async () => {
      prisma.mentorProfile.findUnique.mockResolvedValue(null);
      await expect(
        service.getSlots(mentorId, { duration: 30 }, now),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('isOffered', () => {
    beforeEach(() => {
      prisma.mentorProfile.findUnique.mockResolvedValue(cairoThursday);
    });

    it('accepts a slot on the 30-minute grid inside a window', async () => {
      await expect(
        service.isOffered(mentorId, new Date('2026-12-10T14:30:00.000Z'), 60),
      ).resolves.toBe(true);
    });

    it('rejects a slot off the grid', async () => {
      await expect(
        service.isOffered(mentorId, new Date('2026-12-10T14:15:00.000Z'), 30),
      ).resolves.toBe(false);
    });

    it('rejects a slot that runs past the window', async () => {
      await expect(
        service.isOffered(mentorId, new Date('2026-12-10T15:30:00.000Z'), 60),
      ).resolves.toBe(false);
    });

    it('rejects a slot on another day', async () => {
      await expect(
        service.isOffered(mentorId, new Date('2026-12-11T14:00:00.000Z'), 30),
      ).resolves.toBe(false);
    });
  });
});
