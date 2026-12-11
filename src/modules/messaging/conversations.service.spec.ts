import { RealtimeService } from '../realtime/realtime.service.js';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MessageType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ConversationsService } from './conversations.service.js';
import { SIGNED_MEDIA_URL_TTL_SECONDS } from './messaging.constants.js';

describe('ConversationsService', () => {
  let service: ConversationsService;
  let prisma: {
    $queryRaw: ReturnType<typeof vi.fn>;
    user: {
      findUnique: ReturnType<typeof vi.fn>;
    };
    conversation: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
  };
  let storageService: {
    getSignedUrl: ReturnType<typeof vi.fn>;
  };

  const userAId = '11111111-1111-1111-1111-111111111111';
  const userBId = '22222222-2222-2222-2222-222222222222';
  const conversationId = '33333333-3333-3333-3333-333333333333';
  const messageId = '44444444-4444-4444-4444-444444444444';
  const mockDate = new Date('2026-10-16T12:00:00Z');

  beforeEach(async () => {
    prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: {
        findUnique: vi.fn(),
      },
      conversation: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
      },
    };

    storageService = {
      getSignedUrl: vi
        .fn()
        .mockReturnValue('https://signed.example/last-media'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: RealtimeService, useValue: { emitToUsers: vi.fn() } },
        ConversationsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: StorageService,
          useValue: storageService,
        },
      ],
    }).compile();

    service = module.get<ConversationsService>(ConversationsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getCanonicalParticipants', () => {
    it('should order participants alphabetically by UUID', () => {
      const result1 = service.getCanonicalParticipants(userAId, userBId);
      const result2 = service.getCanonicalParticipants(userBId, userAId);

      expect(result1).toEqual({
        participant1Id: userAId,
        participant2Id: userBId,
      });
      expect(result2).toEqual({
        participant1Id: userAId,
        participant2Id: userBId,
      });
    });
  });

  describe('getOrCreateConversation', () => {
    it('should throw BadRequestException if starting conversation with self', async () => {
      await expect(
        service.getOrCreateConversation(userAId, userAId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException if recipient does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.getOrCreateConversation(userAId, userBId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should return existing conversation if found', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userBId });
      const existingConv = {
        id: conversationId,
        participant1Id: userAId,
        participant2Id: userBId,
        lastMessageAt: mockDate,
        createdAt: mockDate,
        updatedAt: mockDate,
        participant1: { id: userAId, name: 'User A', avatarUrl: null },
        participant2: { id: userBId, name: 'User B', avatarUrl: null },
        messages: [],
      };
      prisma.conversation.findUnique.mockResolvedValue(existingConv);

      const result = await service.getOrCreateConversation(userAId, userBId);

      expect(result.id).toBe(conversationId);
      expect(result.participant1Id).toBe(userAId);
      expect(result.participant2Id).toBe(userBId);
      expect(prisma.conversation.create).not.toHaveBeenCalled();
    });

    it('should create new conversation if not found', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userBId });
      prisma.conversation.findUnique.mockResolvedValue(null);

      const newConv = {
        id: conversationId,
        participant1Id: userAId,
        participant2Id: userBId,
        lastMessageAt: null,
        createdAt: mockDate,
        updatedAt: mockDate,
        participant1: { id: userAId, name: 'User A', avatarUrl: null },
        participant2: { id: userBId, name: 'User B', avatarUrl: null },
        messages: [],
      };
      prisma.conversation.create.mockResolvedValue(newConv);

      const result = await service.getOrCreateConversation(userAId, userBId);

      expect(result.id).toBe(conversationId);
      expect(prisma.conversation.create).toHaveBeenCalledWith({
        data: {
          participant1Id: userAId,
          participant2Id: userBId,
        },
        include: expect.any(Object),
      });
    });
  });

  describe('getUserConversations', () => {
    it('should return mapped conversations with latest message', async () => {
      const mockConvs = [
        {
          id: conversationId,
          participant1Id: userAId,
          participant2Id: userBId,
          lastMessageAt: mockDate,
          createdAt: mockDate,
          updatedAt: mockDate,
          participant1: { id: userAId, name: 'User A', avatarUrl: null },
          participant2: { id: userBId, name: 'User B', avatarUrl: null },
          messages: [
            {
              id: messageId,
              conversationId,
              senderId: userAId,
              type: MessageType.TEXT,
              content: 'Hello World',
              mediaPublicId: null,
              fileName: null,
              fileSize: null,
              mimeType: null,
              replyToId: null,
              isEdited: false,
              deletedAt: null,
              createdAt: mockDate,
              updatedAt: mockDate,
              replyTo: null,
            },
          ],
        },
      ];
      prisma.conversation.findMany.mockResolvedValue(mockConvs);

      const result = await service.getUserConversations(userAId);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(conversationId);
      expect(result[0].lastMessage?.content).toBe('Hello World');
      expect(storageService.getSignedUrl).not.toHaveBeenCalled();
    });

    it('should sign lastMessage mediaUrl and hide mediaPublicId when latest message has media', async () => {
      const publicId = `daleel/conversations/${conversationId}/img-last`;
      prisma.conversation.findMany.mockResolvedValue([
        {
          id: conversationId,
          participant1Id: userAId,
          participant2Id: userBId,
          lastMessageAt: mockDate,
          createdAt: mockDate,
          updatedAt: mockDate,
          participant1: { id: userAId, name: 'User A', avatarUrl: null },
          participant2: { id: userBId, name: 'User B', avatarUrl: null },
          messages: [
            {
              id: messageId,
              conversationId,
              senderId: userAId,
              type: MessageType.IMAGE,
              content: 'Screenshot',
              mediaPublicId: publicId,
              fileName: 'screen.png',
              fileSize: 900,
              mimeType: 'image/png',
              replyToId: null,
              isEdited: false,
              deletedAt: null,
              createdAt: mockDate,
              updatedAt: mockDate,
              replyTo: null,
            },
          ],
        },
      ]);

      const result = await service.getUserConversations(userAId);

      expect(storageService.getSignedUrl).toHaveBeenCalledWith(publicId, {
        format: 'png',
        resourceType: 'image',
        expiresIn: SIGNED_MEDIA_URL_TTL_SECONDS,
      });
      expect(result[0].lastMessage?.mediaUrl).toBe(
        'https://signed.example/last-media',
      );
      expect(result[0].lastMessage?.fileName).toBe('screen.png');
      expect(
        result[0].lastMessage && 'mediaPublicId' in result[0].lastMessage,
      ).toBe(false);
    });
  });

  describe('validateParticipant', () => {
    it('should throw NotFoundException if conversation does not exist', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);

      await expect(
        service.validateParticipant(conversationId, userAId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if user is not a participant', async () => {
      prisma.conversation.findUnique.mockResolvedValue({
        id: conversationId,
        participant1Id: userAId,
        participant2Id: userBId,
      });

      const outsiderId = '99999999-9999-9999-9999-999999999999';
      await expect(
        service.validateParticipant(conversationId, outsiderId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should succeed if user is a participant', async () => {
      const conv = {
        id: conversationId,
        participant1Id: userAId,
        participant2Id: userBId,
      };
      prisma.conversation.findUnique.mockResolvedValue(conv);

      const result = await service.validateParticipant(conversationId, userAId);
      expect(result).toEqual(conv);
    });
  });
});

describe('Conversation read state', () => {
  const query = vi.fn();
  const findUnique = vi.fn();
  const findFirst = vi.fn();
  const emit = vi.fn();
  let service: ConversationsService;
  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        ConversationsService,
        {
          provide: PrismaService,
          useValue: {
            $queryRaw: query,
            conversation: { findUnique },
            message: { findFirst },
          },
        },
        { provide: StorageService, useValue: { getSignedUrl: vi.fn() } },
        { provide: RealtimeService, useValue: { emitToUsers: emit } },
      ],
    }).compile();
    service = module.get(ConversationsService);
    findUnique.mockResolvedValue({
      id: 'chat',
      participant1Id: 'a',
      participant2Id: 'b',
    });
  });
  it('sums all unread conversation counts', async () => {
    query.mockResolvedValue([
      { id: 'one', count: 2 },
      { id: 'two', count: 3 },
    ]);
    expect(await service.getUnreadCount('a')).toEqual({ totalUnread: 5 });
  });
  it('rejects an outsider without updating or emitting', async () => {
    await expect(service.markAsRead('outsider', 'chat')).rejects.toThrow(
      'not a participant',
    );
    expect(query).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
  it('bounds read state to a displayed message and emits only to the reader', async () => {
    const readAt = new Date('2026-11-29T12:00:00Z');
    findFirst.mockResolvedValue({ createdAt: readAt });
    query.mockResolvedValue([{ readAt }]);
    expect(await service.markAsRead('b', 'chat', 'message')).toEqual({
      conversationId: 'chat',
      readAt,
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'message', conversationId: 'chat' },
      select: { createdAt: true },
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(['b'], 'conversationRead', {
      conversationId: 'chat',
      readAt,
    });
  });
  it('rejects a read marker from a different conversation', async () => {
    findFirst.mockResolvedValue(null);
    await expect(
      service.markAsRead('a', 'chat', 'foreign-message'),
    ).rejects.toThrow('Read message not found');
    expect(query).not.toHaveBeenCalled();
  });
  it('does not publish a read event when the database update fails', async () => {
    query.mockRejectedValue(new Error('database unavailable'));
    await expect(service.markAsRead('a', 'chat')).rejects.toThrow(
      'database unavailable',
    );
    expect(emit).not.toHaveBeenCalled();
  });
});
