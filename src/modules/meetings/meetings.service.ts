import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { MeetingStatus } from '@prisma/client';
import type { WebhookEvent } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JoinMeetingResponseDto } from './dto/join-meeting-response.dto.js';
import { MeetingResponseDto } from './dto/meeting-response.dto.js';
import { MeetingWebhookResponseDto } from './dto/meeting-webhook-response.dto.js';
import { LiveKitService } from './livekit.service.js';
import {
  AD_HOC_TOKEN_TTL_SECONDS,
  MEETING_EARLY_JOIN_MINUTES,
  MEETING_LATE_GRACE_MINUTES,
  MEETING_MAX_PARTICIPANTS,
  MEETING_PARTICIPANT_SELECT,
  MIN_TOKEN_TTL_SECONDS,
} from './meetings.constants.js';

export interface CreateMeetingInput {
  readonly participant1Id: string;
  readonly participant2Id: string;
  readonly scheduledStartAt?: Date | null;
  readonly scheduledEndAt?: Date | null;
}

const MEETING_INCLUDE = {
  participant1: { select: MEETING_PARTICIPANT_SELECT },
  participant2: { select: MEETING_PARTICIPANT_SELECT },
} as const;

@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitService: LiveKitService,
  ) {}

  /**
   * Creates a 1-on-1 meeting between two distinct users (scheduled or ad-hoc).
   */
  async createMeeting(input: CreateMeetingInput): Promise<MeetingResponseDto> {
    if (input.participant1Id === input.participant2Id) {
      throw new BadRequestException('Cannot create a meeting with yourself');
    }

    const scheduledStartAt = input.scheduledStartAt ?? null;
    const scheduledEndAt = input.scheduledEndAt ?? null;

    if ((scheduledStartAt === null) !== (scheduledEndAt === null)) {
      throw new BadRequestException(
        'scheduledStartAt and scheduledEndAt must both be provided or both be omitted',
      );
    }

    if (scheduledStartAt !== null && scheduledEndAt !== null) {
      if (
        Number.isNaN(scheduledStartAt.getTime()) ||
        Number.isNaN(scheduledEndAt.getTime())
      ) {
        throw new BadRequestException('Invalid schedule timestamps');
      }
      if (scheduledEndAt.getTime() <= scheduledStartAt.getTime()) {
        throw new BadRequestException(
          'scheduledEndAt must be after scheduledStartAt',
        );
      }
    }

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: [input.participant1Id, input.participant2Id] },
      },
      select: { id: true },
    });

    if (users.length !== 2) {
      throw new NotFoundException('Participant user not found');
    }

    return this.prisma.meeting.create({
      data: {
        roomName: `meeting-${randomUUID()}`,
        participant1Id: input.participant1Id,
        participant2Id: input.participant2Id,
        scheduledStartAt,
        scheduledEndAt,
      },
      include: MEETING_INCLUDE,
    });
  }

  /**
   * Lists all meetings where the given user is one of the two participants.
   */
  async listMeetingsForUser(userId: string): Promise<MeetingResponseDto[]> {
    return this.prisma.meeting.findMany({
      where: {
        OR: [{ participant1Id: userId }, { participant2Id: userId }],
      },
      orderBy: { createdAt: 'desc' },
      include: MEETING_INCLUDE,
    });
  }

  /**
   * Returns meeting metadata if the caller is one of its two participants.
   */
  async getMeetingForUser(
    meetingId: string,
    userId: string,
  ): Promise<MeetingResponseDto> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      include: MEETING_INCLUDE,
    });

    if (!meeting) {
      throw new NotFoundException('Meeting not found');
    }

    if (
      meeting.participant1Id !== userId &&
      meeting.participant2Id !== userId
    ) {
      throw new ForbiddenException('You are not a participant of this meeting');
    }

    return meeting;
  }

  /**
   * Validates participant access and join window, ensures the LiveKit room exists,
   * and returns a scoped LiveKit participant JWT.
   */
  async joinMeeting(
    meetingId: string,
    userId: string,
  ): Promise<JoinMeetingResponseDto> {
    const meeting = await this.getMeetingForUser(meetingId, userId);

    if (meeting.status === MeetingStatus.CANCELLED) {
      throw new BadRequestException('This meeting has been cancelled');
    }

    const nowMs = Date.now();
    const ttlSeconds = this.resolveTokenTtlSeconds(meeting, nowMs);

    const caller =
      meeting.participant1Id === userId
        ? meeting.participant1
        : meeting.participant2;

    await this.livekitService.ensureRoom(
      meeting.roomName,
      MEETING_MAX_PARTICIPANTS,
    );

    const token = await this.livekitService.createParticipantToken({
      roomName: meeting.roomName,
      identity: userId,
      name: caller.name,
      ttlSeconds,
    });

    return {
      token,
      livekitUrl: this.livekitService.getClientUrl(),
      roomName: meeting.roomName,
      meeting,
    };
  }

  /**
   * Verifies a signed LiveKit webhook and updates meeting lifecycle state.
   */
  async handleWebhook(
    rawBody: string | undefined,
    authHeader: string | undefined,
  ): Promise<MeetingWebhookResponseDto> {
    if (!rawBody || !authHeader) {
      throw new UnauthorizedException('Missing webhook payload or signature');
    }

    let event: WebhookEvent;
    try {
      event = await this.livekitService.verifyWebhook(rawBody, authHeader);
    } catch {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const roomName = event.room?.name;
    if (!roomName) {
      return { received: true };
    }

    const meeting = await this.prisma.meeting.findUnique({
      where: { roomName },
    });
    if (!meeting) {
      return { received: true };
    }

    const now = new Date();

    if (event.event === 'room_started') {
      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          ...(meeting.status !== MeetingStatus.CANCELLED
            ? { status: MeetingStatus.ACTIVE }
            : {}),
          ...(meeting.startedAt === null ? { startedAt: now } : {}),
        },
      });
    } else if (event.event === 'room_finished') {
      const shouldResetToScheduled =
        meeting.status !== MeetingStatus.CANCELLED &&
        this.isWithinJoinWindow(meeting, now.getTime());

      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          endedAt: now,
          ...(shouldResetToScheduled
            ? { status: MeetingStatus.SCHEDULED }
            : {}),
        },
      });
    }

    return { received: true };
  }

  private resolveTokenTtlSeconds(
    meeting: Pick<MeetingResponseDto, 'scheduledStartAt' | 'scheduledEndAt'>,
    nowMs: number,
  ): number {
    if (!meeting.scheduledStartAt || !meeting.scheduledEndAt) {
      return AD_HOC_TOKEN_TTL_SECONDS;
    }

    const { windowStartMs, windowEndMs } = this.getJoinWindowBounds(
      meeting.scheduledStartAt,
      meeting.scheduledEndAt,
    );

    if (nowMs < windowStartMs) {
      throw new BadRequestException('Meeting join window has not opened yet');
    }
    if (nowMs > windowEndMs) {
      throw new BadRequestException('Meeting join window has expired');
    }

    return Math.max(
      MIN_TOKEN_TTL_SECONDS,
      Math.floor((windowEndMs - nowMs) / 1000),
    );
  }

  private isWithinJoinWindow(
    meeting: Pick<MeetingResponseDto, 'scheduledStartAt' | 'scheduledEndAt'>,
    nowMs: number,
  ): boolean {
    if (!meeting.scheduledStartAt || !meeting.scheduledEndAt) {
      return true;
    }

    const { windowStartMs, windowEndMs } = this.getJoinWindowBounds(
      meeting.scheduledStartAt,
      meeting.scheduledEndAt,
    );

    return nowMs >= windowStartMs && nowMs <= windowEndMs;
  }

  private getJoinWindowBounds(
    scheduledStartAt: Date,
    scheduledEndAt: Date,
  ): { windowStartMs: number; windowEndMs: number } {
    return {
      windowStartMs:
        scheduledStartAt.getTime() - MEETING_EARLY_JOIN_MINUTES * 60_000,
      windowEndMs:
        scheduledEndAt.getTime() + MEETING_LATE_GRACE_MINUTES * 60_000,
    };
  }
}
