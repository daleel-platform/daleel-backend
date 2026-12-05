import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { RealtimeService } from '../realtime/realtime.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ConversationsService } from './conversations.service.js';
import { DeleteMessageDto } from './dto/delete-message.dto.js';
import { EditMessageDto } from './dto/edit-message.dto.js';
import { MessageQueryDto } from './dto/message-query.dto.js';
import { MessageResponseDto } from './dto/message-response.dto.js';
import { PaginatedMessagesResponseDto } from './dto/paginated-messages-response.dto.js';
import { SendMessageDto } from './dto/send-message.dto.js';
import {
  MESSAGE_REPLY_SELECT,
  createMediaUrlSigner,
  mapMessage,
  resolveMediaStorageMetadata,
  type RawMessageWithReply,
} from './messaging.constants.js';

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);
  private readonly signMediaUrl: (
    publicId: string,
    mimeType: string,
  ) => string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversationsService: ConversationsService,
    private readonly storageService: StorageService,
    private readonly realtime: RealtimeService,
  ) {
    this.signMediaUrl = createMediaUrlSigner(this.storageService);
  }

  /**
   * Creates and persists a new message (or reply), updating the conversation timestamp.
   */
  async createMessage(
    userId: string,
    dto: SendMessageDto,
  ): Promise<MessageResponseDto> {
    const conversation = await this.conversationsService.validateParticipant(
      dto.conversationId,
      userId,
    );

    if (dto.replyToId) {
      const replyTarget = await this.prisma.message.findUnique({
        where: { id: dto.replyToId },
        select: { id: true, conversationId: true },
      });

      if (!replyTarget || replyTarget.conversationId !== dto.conversationId) {
        throw new NotFoundException(
          'Reply target message not found in this conversation',
        );
      }
    }

    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId: dto.conversationId,
          senderId: userId,
          content: dto.content,
          replyToId: dto.replyToId ?? null,
        },
        include: {
          replyTo: {
            select: MESSAGE_REPLY_SELECT,
          },
        },
      }),
      this.prisma.conversation.update({
        where: { id: dto.conversationId },
        data: { lastMessageAt: new Date() },
      }),
    ]);

    const response = mapMessage(message, this.signMediaUrl);
    this.realtime.emitToUsers(
      [conversation.participant1Id, conversation.participant2Id],
      'messageCreated',
      response,
    );
    return response;
  }

  /**
   * Edits the text content of a message owned by the requesting user.
   */
  async editMessage(
    userId: string,
    dto: EditMessageDto,
  ): Promise<MessageResponseDto> {
    const existing = await this.prisma.message.findUnique({
      where: { id: dto.messageId },
      include: {
        conversation: {
          select: { participant1Id: true, participant2Id: true },
        },
        replyTo: {
          select: MESSAGE_REPLY_SELECT,
        },
      },
    });

    if (!existing) {
      throw new NotFoundException('Message not found');
    }

    if (existing.senderId !== userId) {
      throw new ForbiddenException('You can only edit your own messages');
    }

    if (existing.deletedAt !== null) {
      throw new BadRequestException('Cannot edit a deleted message');
    }

    const updated = await this.prisma.message.update({
      where: { id: dto.messageId },
      data: {
        content: dto.content,
        isEdited: true,
      },
      include: {
        replyTo: {
          select: MESSAGE_REPLY_SELECT,
        },
      },
    });

    const response = mapMessage(updated, this.signMediaUrl);
    this.realtime.emitToUsers(
      [
        existing.conversation.participant1Id,
        existing.conversation.participant2Id,
      ],
      'messageUpdated',
      response,
    );
    return response;
  }

  /**
   * Performs a soft delete on a message owned by the requesting user
   * and triggers best-effort cleanup of any associated cloud media asset.
   */
  async deleteMessage(
    userId: string,
    dto: DeleteMessageDto,
  ): Promise<MessageResponseDto> {
    const existing = await this.prisma.message.findUnique({
      where: { id: dto.messageId },
      select: {
        id: true,
        senderId: true,
        deletedAt: true,
        conversation: {
          select: { participant1Id: true, participant2Id: true },
        },
        mediaPublicId: true,
        mimeType: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Message not found');
    }

    if (existing.senderId !== userId) {
      throw new ForbiddenException('You can only delete your own messages');
    }

    if (existing.deletedAt !== null) {
      throw new BadRequestException('Message is already deleted');
    }

    const deleted = await this.prisma.message.update({
      where: { id: dto.messageId },
      data: {
        deletedAt: new Date(),
      },
      include: {
        replyTo: {
          select: MESSAGE_REPLY_SELECT,
        },
      },
    });

    if (existing.mediaPublicId && existing.mimeType) {
      const metadata = resolveMediaStorageMetadata(existing.mimeType);
      if (metadata) {
        try {
          await this.storageService.deleteFile(existing.mediaPublicId, {
            type: 'authenticated',
            resourceType: metadata.resourceType,
          });
        } catch (error) {
          this.logger.warn(
            `Best-effort media deletion failed for message ${existing.id}: ${
              error instanceof Error ? error.message : 'Unknown error'
            }`,
          );
        }
      }
    }

    this.realtime.emitToUsers(
      [
        existing.conversation.participant1Id,
        existing.conversation.participant2Id,
      ],
      'messageDeleted',
      {
        messageId: deleted.id,
        conversationId: deleted.conversationId,
        isDeleted: true,
      },
    );
    return mapMessage(deleted, this.signMediaUrl);
  }

  /**
   * Retrieves paginated historical messages using native cursor-based pagination.
   */
  async getConversationMessages(
    userId: string,
    conversationId: string,
    query: MessageQueryDto,
  ): Promise<PaginatedMessagesResponseDto> {
    await this.conversationsService.validateParticipant(conversationId, userId);

    if (query.cursor) {
      const cursorExists = await this.prisma.message.findFirst({
        where: { id: query.cursor, conversationId },
        select: { id: true },
      });

      if (!cursorExists) {
        throw new NotFoundException(
          'Cursor message not found in this conversation',
        );
      }
    }

    const limit = query.limit ?? 30;

    // Fetch limit + 1 using native cursor pagination to reliably determine hasMore
    const messages = await this.prisma.message.findMany({
      where: { conversationId },
      cursor: query.cursor ? { id: query.cursor } : undefined,
      skip: query.cursor ? 1 : 0,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        replyTo: {
          select: MESSAGE_REPLY_SELECT,
        },
      },
    });

    const hasMore = messages.length > limit;
    const batch = hasMore ? messages.slice(0, limit) : messages;

    // Reverse to present messages in chronological order (oldest to newest)
    const chronological = [...batch].reverse();

    // The oldest message in the returned batch serves as the nextCursor for fetching older messages
    const nextCursor = hasMore ? (chronological[0]?.id ?? null) : null;

    return {
      items: chronological.map((msg) => mapMessage(msg, this.signMediaUrl)),
      nextCursor,
      hasMore,
    };
  }

  /**
   * Exposes message mapping helper for callers.
   */
  mapMessage(raw: RawMessageWithReply): MessageResponseDto {
    return mapMessage(raw, this.signMediaUrl);
  }
}
