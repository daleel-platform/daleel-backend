import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MeetingStatus, type Prisma, SessionStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import {
  MentorAvailabilityService,
  overlapsAny,
} from '../mentor-availability/mentor-availability.service.js';
import {
  MAX_BOOKING_DAYS_AHEAD,
  MIN_BOOKING_NOTICE_HOURS,
  SESSION_CUTOFF_HOURS,
} from '../mentor-availability/scheduling.constants.js';
import type { CreateSessionDto } from './dto/create-session.dto.js';
import type { SessionQueryDto } from './dto/session-query.dto.js';
import type { SessionResponseDto } from './dto/session-response.dto.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const PERSON_SELECT = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
} as const;

const SESSION_INCLUDE = {
  mentee: { select: PERSON_SELECT },
  mentorProfile: {
    select: { id: true, headline: true, user: { select: PERSON_SELECT } },
  },
} as const;

type SessionWithPeople = Prisma.MentorshipSessionGetPayload<{
  include: typeof SESSION_INCLUDE;
}>;

interface Person {
  readonly email: string;
  readonly name: string;
}

function cutoff(startAt: Date): Date {
  return new Date(startAt.getTime() - SESSION_CUTOFF_HOURS * HOUR_MS);
}

const WHEN_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
});

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: MentorAvailabilityService,
    private readonly mail: MailService,
  ) {}

  /** A mentee requests one of the mentor's slots. The mentor must approve it. */
  async request(
    menteeId: string,
    dto: CreateSessionDto,
    now: Date = new Date(),
  ): Promise<SessionResponseDto> {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(startAt.getTime() + dto.durationMinutes * 60_000);

    if (
      startAt.getTime() <
      now.getTime() + MIN_BOOKING_NOTICE_HOURS * HOUR_MS
    ) {
      throw new BadRequestException(
        `Sessions must be requested at least ${MIN_BOOKING_NOTICE_HOURS} hours in advance`,
      );
    }
    if (startAt.getTime() > now.getTime() + MAX_BOOKING_DAYS_AHEAD * DAY_MS) {
      throw new BadRequestException(
        `Sessions can be requested at most ${MAX_BOOKING_DAYS_AHEAD} days in advance`,
      );
    }

    const mentor = await this.prisma.mentorProfile.findUnique({
      where: { id: dto.mentorId, isActive: true },
      select: { userId: true },
    });
    if (!mentor) throw new NotFoundException('Mentor profile not found');
    if (mentor.userId === menteeId) {
      throw new BadRequestException('You cannot book a session with yourself');
    }

    const offered = await this.availability.isOffered(
      dto.mentorId,
      startAt,
      dto.durationMinutes,
    );
    if (!offered) {
      throw new BadRequestException(
        "This time is not in the mentor's availability",
      );
    }

    const session = await this.prisma.$transaction(async (tx) => {
      // Lock the mentor so concurrent requests for them are checked one at a time.
      await tx.$queryRaw`SELECT id FROM mentor_profiles WHERE id = ${dto.mentorId} FOR UPDATE`;

      const blocked = await this.availability.findBlockedIntervals(
        tx,
        dto.mentorId,
        startAt,
        endAt,
      );
      if (overlapsAny({ startAt, endAt }, blocked)) {
        throw new ConflictException('This slot is no longer available');
      }

      return tx.mentorshipSession.create({
        data: {
          mentorProfileId: dto.mentorId,
          menteeId,
          startAt,
          endAt,
          durationMinutes: dto.durationMinutes,
          topic: dto.topic,
          notes: dto.notes ?? null,
        },
        include: SESSION_INCLUDE,
      });
    });

    await this.notify(
      session.mentorProfile.user,
      'New session request',
      `${session.mentee.name} has requested a mentorship session with you. Please accept or decline it before ${this.formatWhen(cutoff(startAt))}, or it will expire.`,
      session,
    );

    return this.toResponse(session);
  }

  async list(
    userId: string,
    query: SessionQueryDto,
    now: Date = new Date(),
  ): Promise<SessionResponseDto[]> {
    await this.settle(now);

    const asMentor = { mentorProfile: { userId } };
    const asMentee = { menteeId: userId };
    const sessions = await this.prisma.mentorshipSession.findMany({
      where: {
        ...(query.role === 'mentor'
          ? asMentor
          : query.role === 'mentee'
            ? asMentee
            : { OR: [asMentor, asMentee] }),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { startAt: 'asc' },
      include: SESSION_INCLUDE,
    });
    return sessions.map((session) => this.toResponse(session));
  }

  async getOne(
    userId: string,
    id: string,
    now: Date = new Date(),
  ): Promise<SessionResponseDto> {
    await this.settle(now);
    return this.toResponse(await this.findForParticipant(userId, id));
  }

  /** The mentor accepts a pending request, which creates its meeting. */
  async confirm(
    userId: string,
    id: string,
    now: Date = new Date(),
  ): Promise<SessionResponseDto> {
    await this.settle(now);
    const session = await this.findForParticipant(userId, id);
    this.assertMentor(userId, session, 'confirm');
    this.assertPending(session, 'confirmed');

    const confirmed = await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, session, SessionStatus.PENDING, now, {
        status: SessionStatus.CONFIRMED,
      });
      const meeting = await tx.meeting.create({
        data: {
          roomName: `meeting-${randomUUID()}`,
          participant1Id: session.mentorProfile.user.id,
          participant2Id: session.menteeId,
          scheduledStartAt: session.startAt,
          scheduledEndAt: session.endAt,
        },
      });
      return tx.mentorshipSession.update({
        where: { id },
        data: { meetingId: meeting.id },
        include: SESSION_INCLUDE,
      });
    });

    await this.notify(
      confirmed.mentee,
      'Session confirmed',
      `${confirmed.mentorProfile.user.name} has accepted your session request. You can join it from My Sessions shortly before it starts.`,
      confirmed,
    );
    return this.toResponse(confirmed);
  }

  /** The mentor turns down a pending request. */
  async decline(
    userId: string,
    id: string,
    now: Date = new Date(),
  ): Promise<SessionResponseDto> {
    await this.settle(now);
    const session = await this.findForParticipant(userId, id);
    this.assertMentor(userId, session, 'decline');
    this.assertPending(session, 'declined');

    const declined = await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, session, SessionStatus.PENDING, now, {
        status: SessionStatus.DECLINED,
      });
      return tx.mentorshipSession.findUniqueOrThrow({
        where: { id },
        include: SESSION_INCLUDE,
      });
    });

    await this.notify(
      declined.mentee,
      'Session request declined',
      `${declined.mentorProfile.user.name} can't take this session. You can request another time from their profile.`,
      declined,
    );
    return this.toResponse(declined);
  }

  /** Either participant cancels a pending or confirmed session. */
  async cancel(
    userId: string,
    id: string,
    now: Date = new Date(),
  ): Promise<SessionResponseDto> {
    await this.settle(now);
    const session = await this.findForParticipant(userId, id);

    if (
      session.status !== SessionStatus.PENDING &&
      session.status !== SessionStatus.CONFIRMED
    ) {
      throw new BadRequestException(
        'Only pending or confirmed sessions can be cancelled',
      );
    }
    if (now.getTime() >= cutoff(session.startAt).getTime()) {
      throw new BadRequestException(
        `Sessions can only be cancelled up to ${SESSION_CUTOFF_HOURS} hours before they start`,
      );
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, session, session.status, now, {
        status: SessionStatus.CANCELLED,
        cancelledById: userId,
        cancelledAt: now,
      });
      if (session.meetingId) {
        await tx.meeting.update({
          where: { id: session.meetingId },
          data: { status: MeetingStatus.CANCELLED },
        });
      }
      return tx.mentorshipSession.findUniqueOrThrow({
        where: { id },
        include: SESSION_INCLUDE,
      });
    });

    const isMentor = cancelled.mentorProfile.user.id === userId;
    const canceller = isMentor
      ? cancelled.mentorProfile.user
      : cancelled.mentee;
    await this.notify(
      isMentor ? cancelled.mentee : cancelled.mentorProfile.user,
      'Session cancelled',
      `${canceller.name} has cancelled this session.`,
      cancelled,
    );
    return this.toResponse(cancelled);
  }

  /**
   * Expires requests left unanswered past their cutoff and completes confirmed
   * sessions that have ended. Runs before reads so results never go stale.
   */
  private async settle(now: Date): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.mentorshipSession.updateMany({
        where: {
          status: SessionStatus.PENDING,
          startAt: {
            lte: new Date(now.getTime() + SESSION_CUTOFF_HOURS * HOUR_MS),
          },
        },
        data: { status: SessionStatus.EXPIRED },
      }),
      this.prisma.mentorshipSession.updateMany({
        where: { status: SessionStatus.CONFIRMED, endAt: { lte: now } },
        data: { status: SessionStatus.COMPLETED },
      }),
    ]);
  }

  /**
   * Moves a session out of `from` only if nothing changed it since it was read
   * and its cutoff has not passed; otherwise reports a conflict.
   */
  private async transition(
    tx: Prisma.TransactionClient,
    session: SessionWithPeople,
    from: SessionStatus,
    now: Date,
    data: Prisma.MentorshipSessionUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.mentorshipSession.updateMany({
      where: {
        id: session.id,
        status: from,
        startAt: {
          gt: new Date(now.getTime() + SESSION_CUTOFF_HOURS * HOUR_MS),
        },
      },
      data,
    });
    if (count === 0) {
      throw new ConflictException(
        'This session was changed by someone else. Refresh and try again.',
      );
    }
  }

  private async findForParticipant(
    userId: string,
    id: string,
  ): Promise<SessionWithPeople> {
    const session = await this.prisma.mentorshipSession.findUnique({
      where: { id },
      include: SESSION_INCLUDE,
    });
    if (!session) throw new NotFoundException('Session not found');
    if (
      session.menteeId !== userId &&
      session.mentorProfile.user.id !== userId
    ) {
      throw new ForbiddenException('You are not a participant of this session');
    }
    return session;
  }

  private assertMentor(
    userId: string,
    session: SessionWithPeople,
    action: string,
  ): void {
    if (session.mentorProfile.user.id !== userId) {
      throw new ForbiddenException(
        `Only the mentor can ${action} this session`,
      );
    }
  }

  private assertPending(session: SessionWithPeople, verb: string): void {
    if (session.status !== SessionStatus.PENDING) {
      throw new BadRequestException(`Only pending requests can be ${verb}`);
    }
  }

  private async notify(
    to: Person,
    subject: string,
    message: string,
    session: SessionWithPeople,
  ): Promise<void> {
    try {
      await this.mail.sendSessionUpdateEmail(to.email, subject, {
        name: to.name,
        heading: subject,
        message,
        topic: session.topic,
        when: `${this.formatWhen(session.startAt)}–${TIME_FORMAT.format(session.endAt)} UTC`,
      });
    } catch (error) {
      // The session change already succeeded; a mail outage must not undo it.
      this.logger.warn(
        `Failed to send "${subject}" email for session ${session.id}: ${(error as Error).message}`,
      );
    }
  }

  private formatWhen(date: Date): string {
    return WHEN_FORMAT.format(date);
  }

  private toResponse(session: SessionWithPeople): SessionResponseDto {
    const mentorUser = session.mentorProfile.user;
    return {
      id: session.id,
      status: session.status,
      startAt: session.startAt,
      endAt: session.endAt,
      durationMinutes: session.durationMinutes,
      topic: session.topic,
      notes: session.notes,
      mentor: {
        id: session.mentorProfile.id,
        userId: mentorUser.id,
        name: mentorUser.name,
        avatarUrl: mentorUser.avatarUrl,
        headline: session.mentorProfile.headline,
      },
      mentee: {
        id: session.mentee.id,
        name: session.mentee.name,
        avatarUrl: session.mentee.avatarUrl,
      },
      meetingId: session.meetingId,
      cancellableUntil: cutoff(session.startAt),
      cancelledById: session.cancelledById,
      cancelledAt: session.cancelledAt,
      createdAt: session.createdAt,
    };
  }
}
