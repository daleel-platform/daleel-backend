import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RealtimeService } from '../realtime/realtime.service.js';
import {
  ConversationReadResponseDto,
  UnreadCountResponseDto,
} from './dto/conversation-read-response.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ConversationResponseDto } from './dto/conversation-response.dto.js';
import {
  CONVERSATION_PARTICIPANT_SELECT,
  MESSAGE_REPLY_SELECT,
  createMediaUrlSigner,
  mapMessage,
  type RawConversationWithDetails,
} from './messaging.constants.js';

@Injectable()
export class ConversationsService {
  private readonly signMediaUrl: (
    publicId: string,
    mimeType: string,
  ) => string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly realtime: RealtimeService,
  ) {
    this.signMediaUrl = createMediaUrlSigner(this.storageService);
  }

  /**
   * Enforces canonical alphabetical ordering for 1-to-1 conversation participants.
   */
  getCanonicalParticipants(
    userA: string,
    userB: string,
  ): { participant1Id: string; participant2Id: string } {
    return userA < userB
      ? { participant1Id: userA, participant2Id: userB }
      : { participant1Id: userB, participant2Id: userA };
  }

  /**
   * Initiates or retrieves an existing 1-to-1 conversation between two users.
   */
  async getOrCreateConversation(
    userId: string,
    recipientId: string,
  ): Promise<ConversationResponseDto> {
    if (userId === recipientId) {
      throw new BadRequestException(
        'Cannot start a conversation with yourself',
      );
    }

    const recipient = await this.prisma.user.findUnique({
      where: { id: recipientId },
      select: { id: true },
    });
    if (!recipient) {
      throw new NotFoundException('Recipient user not found');
    }

    const { participant1Id, participant2Id } = this.getCanonicalParticipants(
      userId,
      recipientId,
    );

    const includeOptions = {
      participant1: { select: CONVERSATION_PARTICIPANT_SELECT },
      participant2: { select: CONVERSATION_PARTICIPANT_SELECT },
      messages: {
        take: 1,
        orderBy: { createdAt: 'desc' as const },
        include: {
          replyTo: {
            select: MESSAGE_REPLY_SELECT,
          },
        },
      },
    };

    let conversation = await this.prisma.conversation.findUnique({
      where: {
        participant1Id_participant2Id: { participant1Id, participant2Id },
      },
      include: includeOptions,
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: { participant1Id, participant2Id },
        include: includeOptions,
      });
    }

    const counts = await this.getUnreadCounts(userId);
    return this.mapConversation(conversation, counts.get(conversation.id) ?? 0);
  }

  /**
   * Retrieves all conversations for the given user, ordered by last activity.
   */
  async getUserConversations(
    userId: string,
  ): Promise<ConversationResponseDto[]> {
    const conversations = await this.prisma.conversation.findMany({
      where: {
        OR: [{ participant1Id: userId }, { participant2Id: userId }],
      },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      include: {
        participant1: { select: CONVERSATION_PARTICIPANT_SELECT },
        participant2: { select: CONVERSATION_PARTICIPANT_SELECT },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          include: {
            replyTo: {
              select: MESSAGE_REPLY_SELECT,
            },
          },
        },
      },
    });

    const counts = await this.getUnreadCounts(userId);
    return conversations.map((conv) =>
      this.mapConversation(conv, counts.get(conv.id) ?? 0),
    );
  }

  private async getUnreadCounts(userId: string): Promise<Map<string, number>> {
    // One grouped query for all conversations, with database-side timestamp comparison.
    const rows = await this.prisma.$queryRaw<
      { id: string; count: number }[]
    >(Prisma.sql`
      SELECT c.id, COUNT(m.id)::int AS count
      FROM conversations c
      JOIN messages m ON m.conversation_id = c.id
      WHERE (c.participant_1_id = ${userId} OR c.participant_2_id = ${userId})
        AND m.sender_id <> ${userId} AND m.deleted_at IS NULL
        AND (CASE WHEN c.participant_1_id = ${userId}
          THEN c.participant_1_last_read_at ELSE c.participant_2_last_read_at END IS NULL
          OR m.created_at > CASE WHEN c.participant_1_id = ${userId}
          THEN c.participant_1_last_read_at ELSE c.participant_2_last_read_at END)
      GROUP BY c.id
    `);
    return new Map(rows.map((row) => [row.id, row.count]));
  }

  async getUnreadCount(userId: string): Promise<UnreadCountResponseDto> {
    const counts = await this.getUnreadCounts(userId);
    return {
      totalUnread: [...counts.values()].reduce((sum, count) => sum + count, 0),
    };
  }

  async markAsRead(
    userId: string,
    conversationId: string,
    lastMessageId?: string,
  ): Promise<ConversationReadResponseDto> {
    const requestedAt = new Date();
    const conversation = await this.validateParticipant(conversationId, userId);
    let readAt = requestedAt;
    if (lastMessageId) {
      const message = await this.prisma.message.findFirst({
        where: { id: lastMessageId, conversationId },
        select: { createdAt: true },
      });
      if (!message)
        throw new NotFoundException(
          'Read message not found in this conversation',
        );
      readAt = message.createdAt;
    }
    const column =
      conversation.participant1Id === userId
        ? Prisma.sql`participant_1_last_read_at`
        : Prisma.sql`participant_2_last_read_at`;
    // GREATEST is evaluated under the row lock, so concurrent requests cannot regress state.
    const [updated] = await this.prisma.$queryRaw<
      { readAt: Date }[]
    >(Prisma.sql`
      UPDATE conversations SET ${column} = GREATEST(${column}, ${readAt})
      WHERE id = ${conversationId} RETURNING ${column} AS "readAt"
    `);
    if (!updated) throw new NotFoundException('Conversation not found');
    const result = { conversationId, readAt: updated.readAt };
    this.realtime.emitToUsers([userId], 'conversationRead', result);
    return result;
  }

  /**
   * Validates that a user is an active participant in the specified conversation.
   */
  async validateParticipant(
    conversationId: string,
    userId: string,
  ): Promise<{ id: string; participant1Id: string; participant2Id: string }> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, participant1Id: true, participant2Id: true },
    });

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    if (
      conversation.participant1Id !== userId &&
      conversation.participant2Id !== userId
    ) {
      throw new ForbiddenException(
        'You are not a participant in this conversation',
      );
    }

    return conversation;
  }

  /**
   * Serializes a conversation entity including its latest message preview.
   */
  mapConversation(
    raw: RawConversationWithDetails,
    unreadCount = 0,
  ): ConversationResponseDto {
    const latestRaw = raw.messages[0] ?? null;
    const lastMessage = latestRaw
      ? mapMessage(latestRaw, this.signMediaUrl)
      : null;

    return {
      unreadCount,
      id: raw.id,
      participant1Id: raw.participant1Id,
      participant2Id: raw.participant2Id,
      participant1: raw.participant1,
      participant2: raw.participant2,
      lastMessage,
      lastMessageAt: raw.lastMessageAt,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }
}
