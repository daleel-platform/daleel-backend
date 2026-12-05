import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService', () => {
  const row = {
    id: 'notification',
    userId: 'recipient',
    type: NotificationType.SYSTEM,
    title: 'Title',
    body: 'Body',
    link: '/sessions/1',
    metadata: { sessionId: '1' },
    readAt: null,
    createdAt: new Date(),
  };
  const prisma = {
    notification: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    $queryRaw: vi.fn(),
  };
  const realtime = { emitToUsers: vi.fn() };
  let service: NotificationsService;
  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.notification.create.mockResolvedValue(row);
    const module = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeService, useValue: realtime },
      ],
    }).compile();
    service = module.get(NotificationsService);
  });
  it('persists before emitting a safe response only to the recipient', async () => {
    realtime.emitToUsers.mockImplementation(() =>
      expect(prisma.notification.create).toHaveBeenCalledOnce(),
    );
    const response = await service.notify(row);
    expect(response).not.toHaveProperty('userId');
    expect(response.metadata).toEqual({ sessionId: '1' });
    expect(realtime.emitToUsers).toHaveBeenCalledWith(
      ['recipient'],
      'notificationCreated',
      response,
    );
  });
  it('does not emit after persistence fails', async () => {
    prisma.notification.create.mockRejectedValue(new Error('database'));
    await expect(service.notify(row)).rejects.toThrow('database');
    expect(realtime.emitToUsers).not.toHaveBeenCalled();
  });
  it('retains the saved result when live delivery fails', async () => {
    realtime.emitToUsers.mockImplementation(() => {
      throw new Error('transport');
    });
    await expect(service.notify(row)).resolves.toHaveProperty('id', row.id);
    expect(prisma.notification.create).toHaveBeenCalledOnce();
  });
  it.each([
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    '/%2fevil.test',
    '/%5cevil.test',
    'javascript:alert(1)',
    '/%0aevil',
    '/%',
  ])('rejects unsafe link %s', async (link) => {
    await expect(service.notify({ ...row, link })).rejects.toThrow();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });
  it('rejects empty content', async () => {
    await expect(service.notify({ ...row, title: '  ' })).rejects.toThrow();
  });
  it('scopes and bounds pagination, including equal timestamps', async () => {
    prisma.notification.findFirst.mockResolvedValue(row);
    prisma.notification.findMany.mockResolvedValue([
      row,
      { ...row, id: 'older' },
    ]);
    const result = await service.list('recipient', {
      cursor: row.id,
      limit: 1,
    });
    expect(result).toMatchObject({ hasMore: true, nextCursor: row.id });
    expect(result.items).toHaveLength(1);
    expect(prisma.notification.findFirst).toHaveBeenCalledWith({
      where: { id: row.id, userId: 'recipient' },
      select: { id: true, createdAt: true },
    });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'recipient',
          OR: [
            { createdAt: { lt: row.createdAt } },
            { createdAt: row.createdAt, id: { lt: row.id } },
          ],
        },
        take: 2,
      }),
    );
  });
  it('rejects missing or foreign cursors', async () => {
    prisma.notification.findFirst.mockResolvedValue(null);
    await expect(
      service.list('recipient', { cursor: 'foreign', limit: 20 }),
    ).rejects.toThrow('Invalid notification cursor');
  });
  it('counts only the callers unread records', async () => {
    prisma.notification.count.mockResolvedValue(3);
    expect(await service.unreadCount('recipient')).toEqual({ unreadCount: 3 });
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: { userId: 'recipient', readAt: null },
    });
  });
  it('returns 404 and emits nothing for missing or foreign notifications', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(service.read('recipient', 'foreign')).rejects.toThrow(
      'Notification not found',
    );
    expect(realtime.emitToUsers).not.toHaveBeenCalled();
  });
  it('emits the persisted read timestamp only to the reader', async () => {
    const readAt = new Date();
    prisma.$queryRaw.mockResolvedValue([{ readAt }]);
    expect(await service.read('recipient', row.id)).toEqual({
      notificationId: row.id,
      readAt,
    });
    expect(realtime.emitToUsers).toHaveBeenCalledWith(
      ['recipient'],
      'notificationRead',
      { notificationId: row.id, readAt },
    );
  });
  it('read-all emits only to the caller after the database succeeds', async () => {
    const readAt = new Date();
    prisma.$queryRaw.mockResolvedValue([{ readAt }]);
    expect(await service.readAll('recipient')).toEqual({ readAt });
    expect(realtime.emitToUsers).toHaveBeenCalledWith(
      ['recipient'],
      'notificationsReadAll',
      { readAt },
    );
  });
  it('failed read-all does not publish success', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('database'));
    await expect(service.readAll('recipient')).rejects.toThrow();
    expect(realtime.emitToUsers).not.toHaveBeenCalled();
  });
});
