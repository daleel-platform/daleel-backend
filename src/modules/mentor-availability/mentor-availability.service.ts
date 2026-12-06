import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma, SessionStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AvailabilityResponseDto } from './dto/availability-response.dto.js';
import { SlotsResponseDto } from './dto/slots-response.dto.js';
import type { SlotsQueryDto } from './dto/slots-query.dto.js';
import type { UpdateAvailabilityDto } from './dto/update-availability.dto.js';
import {
  MAX_BOOKING_DAYS_AHEAD,
  MAX_SLOTS_RANGE_DAYS,
  MIN_BOOKING_NOTICE_HOURS,
  MINUTES_PER_DAY,
  SESSION_BUFFER_MINUTES,
  SLOT_STEP_MINUTES,
} from './scheduling.constants.js';
import { fromZoned, isValidTimeZone, toZoned } from './zoned-time.js';

const DEFAULT_SLOTS_RANGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;

interface Window {
  readonly dayOfWeek: number;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface Interval {
  readonly startAt: Date;
  readonly endAt: Date;
}

function parseTime(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function formatTime(minuteOfDay: number): string {
  const hours = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const minutes = String(minuteOfDay % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

@Injectable()
export class MentorAvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async getOwn(userId: string): Promise<AvailabilityResponseDto> {
    const profile = await this.prisma.mentorProfile.findUnique({
      where: { userId },
      select: { timezone: true, availability: true },
    });
    if (!profile) throw new NotFoundException('Mentor profile not found');
    return this.toResponse(profile.timezone, profile.availability);
  }

  /** Replaces the mentor's timezone and all of their weekly windows. */
  async replaceOwn(
    userId: string,
    dto: UpdateAvailabilityDto,
  ): Promise<AvailabilityResponseDto> {
    if (!isValidTimeZone(dto.timezone)) {
      throw new BadRequestException('timezone must be a valid IANA timezone');
    }

    const windows: Window[] = dto.windows.map((window) => ({
      dayOfWeek: window.dayOfWeek,
      startMinute: parseTime(window.startTime),
      endMinute: parseTime(window.endTime),
    }));
    this.assertValidWindows(windows);

    const profile = await this.prisma.mentorProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundException('Mentor profile not found');

    await this.prisma.$transaction([
      this.prisma.mentorProfile.update({
        where: { id: profile.id },
        data: { timezone: dto.timezone },
      }),
      this.prisma.mentorAvailability.deleteMany({
        where: { mentorProfileId: profile.id },
      }),
      this.prisma.mentorAvailability.createMany({
        data: windows.map((window) => ({
          ...window,
          mentorProfileId: profile.id,
        })),
      }),
    ]);

    return this.toResponse(dto.timezone, windows);
  }

  /** Bookable slots for an active mentor within the requested range. */
  async getSlots(
    mentorProfileId: string,
    query: SlotsQueryDto,
    now: Date = new Date(),
  ): Promise<SlotsResponseDto> {
    const from = query.from ? new Date(query.from) : now;
    const to = query.to
      ? new Date(query.to)
      : new Date(from.getTime() + DEFAULT_SLOTS_RANGE_DAYS * DAY_MS);
    if (to.getTime() <= from.getTime()) {
      throw new BadRequestException('to must be after from');
    }
    if (to.getTime() - from.getTime() > MAX_SLOTS_RANGE_DAYS * DAY_MS) {
      throw new BadRequestException(
        `The range can cover at most ${MAX_SLOTS_RANGE_DAYS} days`,
      );
    }

    const profile = await this.prisma.mentorProfile.findUnique({
      where: { id: mentorProfileId, isActive: true },
      select: { timezone: true, availability: true },
    });
    if (!profile) throw new NotFoundException('Mentor profile not found');

    const earliest = Math.max(
      from.getTime(),
      now.getTime() + MIN_BOOKING_NOTICE_HOURS * HOUR_MS,
    );
    const latest = Math.min(
      to.getTime(),
      now.getTime() + MAX_BOOKING_DAYS_AHEAD * DAY_MS,
    );
    const durationMs = query.duration * MINUTE_MS;

    const blocked = await this.findBlockedIntervals(
      this.prisma,
      mentorProfileId,
      new Date(earliest),
      new Date(latest + durationMs),
    );

    const slots: Interval[] = [];
    if (earliest < latest) {
      const first = toZoned(new Date(earliest), profile.timezone);
      const days = Math.ceil((latest - earliest) / DAY_MS) + 2; // covers offset edges

      for (let i = -1; i < days; i++) {
        const date = new Date(
          Date.UTC(first.year, first.month - 1, first.day + i),
        );
        const dayOfWeek = date.getUTCDay();

        for (const window of profile.availability) {
          if (window.dayOfWeek !== dayOfWeek) continue;
          for (
            let minute = window.startMinute;
            minute + query.duration <= window.endMinute;
            minute += SLOT_STEP_MINUTES
          ) {
            const startAt = fromZoned(
              date.getUTCFullYear(),
              date.getUTCMonth() + 1,
              date.getUTCDate(),
              minute,
              profile.timezone,
            );
            const start = startAt.getTime();
            if (start < earliest || start >= latest) continue;
            const endAt = new Date(start + durationMs);
            if (overlapsAny({ startAt, endAt }, blocked)) continue;
            slots.push({ startAt, endAt });
          }
        }
      }
    }

    slots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    return { duration: query.duration, timezone: profile.timezone, slots };
  }

  /**
   * Whether the mentor's weekly availability offers a slot starting exactly at
   * `startAt` and lasting `durationMinutes`. Notice and conflicts are not checked.
   */
  async isOffered(
    mentorProfileId: string,
    startAt: Date,
    durationMinutes: number,
  ): Promise<boolean> {
    if (startAt.getTime() % MINUTE_MS !== 0) return false;

    const profile = await this.prisma.mentorProfile.findUnique({
      where: { id: mentorProfileId },
      select: { timezone: true, availability: true },
    });
    if (!profile) return false;

    const local = toZoned(startAt, profile.timezone);
    return profile.availability.some(
      (window) =>
        window.dayOfWeek === local.dayOfWeek &&
        local.minuteOfDay >= window.startMinute &&
        local.minuteOfDay + durationMinutes <= window.endMinute &&
        (local.minuteOfDay - window.startMinute) % SLOT_STEP_MINUTES === 0,
    );
  }

  /**
   * Pending and confirmed sessions of a mentor near the given range, widened by
   * the buffer kept around every session. Pass a transaction client to read
   * inside a transaction.
   */
  async findBlockedIntervals(
    client: Prisma.TransactionClient,
    mentorProfileId: string,
    from: Date,
    to: Date,
  ): Promise<Interval[]> {
    const bufferMs = SESSION_BUFFER_MINUTES * MINUTE_MS;
    const sessions = await client.mentorshipSession.findMany({
      where: {
        mentorProfileId,
        status: { in: [SessionStatus.PENDING, SessionStatus.CONFIRMED] },
        startAt: { lt: new Date(to.getTime() + bufferMs) },
        endAt: { gt: new Date(from.getTime() - bufferMs) },
      },
      select: { startAt: true, endAt: true },
    });
    return sessions.map((session) => ({
      startAt: new Date(session.startAt.getTime() - bufferMs),
      endAt: new Date(session.endAt.getTime() + bufferMs),
    }));
  }

  private assertValidWindows(windows: Window[]): void {
    for (const window of windows) {
      if (
        window.endMinute <= window.startMinute ||
        window.endMinute > MINUTES_PER_DAY
      ) {
        throw new BadRequestException('Each window must end after it starts');
      }
    }

    const sorted = [...windows].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute,
    );
    for (let i = 1; i < sorted.length; i++) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      if (
        previous.dayOfWeek === current.dayOfWeek &&
        current.startMinute < previous.endMinute
      ) {
        throw new BadRequestException('Windows on the same day cannot overlap');
      }
    }
  }

  private toResponse(
    timezone: string,
    windows: readonly Window[],
  ): AvailabilityResponseDto {
    return {
      timezone,
      windows: [...windows]
        .sort(
          (a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute,
        )
        .map((window) => ({
          dayOfWeek: window.dayOfWeek,
          startTime: formatTime(window.startMinute),
          endTime: formatTime(window.endMinute),
        })),
    };
  }
}

export function overlapsAny(
  slot: Interval,
  intervals: readonly Interval[],
): boolean {
  return intervals.some(
    (interval) =>
      slot.startAt.getTime() < interval.endAt.getTime() &&
      slot.endAt.getTime() > interval.startAt.getTime(),
  );
}
