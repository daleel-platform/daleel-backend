import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationsService } from './conversations.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';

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
