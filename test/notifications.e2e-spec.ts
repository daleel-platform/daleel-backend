import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';

describe('Notifications (database and HTTP integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notifications: NotificationsService;
  let userId: string;
  let otherId: string;
  let token: string;
  let otherToken: string;
  let url: string;
  const sockets: Socket[] = [];
  const notify = (recipient = userId) =>
    notifications.notify({
      userId: recipient,
      type: 'SYSTEM',
      title: 'Update',
      body: 'Details',
      link: '/sessions/1',
      metadata: { sessionId: '1' },
    });
  const connect = async (accessToken: string) => {
    const socket = io(url, {
      auth: { token: accessToken },
      transports: ['websocket'],
      autoConnect: false,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.connect();
    });
    // Wait until asynchronous JWT verification has joined the personal room.
    const { MessagingGateway } =
      await import('../src/modules/messaging/messaging.gateway.js');
    const server = app.get(MessagingGateway).server;
    await expect
      .poll(() => server.sockets.sockets.get(socket.id!)?.rooms.size)
      .toBe(2);
    return socket;
  };
  beforeAll(async () => {
    app = (
      await Test.createTestingModule({ imports: [AppModule] }).compile()
    ).createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0);
    url = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);
    const suffix = randomUUID();
    const users = await Promise.all(
      ['a', 'b'].map((name) =>
        prisma.user.create({
          data: {
            email: `notifications-${name}-${suffix}@example.com`,
            name,
            passwordHash: 'test',
          },
        }),
      ),
    );
    [userId, otherId] = users.map((user) => user.id);
    const jwt = app.get(JwtService);
    const secret = app.get(ConfigService).getOrThrow<string>('JWT_SECRET');
    [token, otherToken] = await Promise.all(
      [userId, otherId].map((sub) =>
        jwt.signAsync({ sub }, { secret, expiresIn: 900 }),
      ),
    );
  });
  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: [userId, otherId] } },
    });
  });
  afterAll(async () => {
    sockets.forEach((socket) => socket.disconnect());
    if (prisma && userId)
      await prisma.user.deleteMany({
        where: { id: { in: [userId, otherId] } },
      });
    await app?.close();
  });
  it('protects all endpoints, validates queries and UUIDs, and has no public creation endpoint', async () => {
    for (const path of ['/notifications', '/notifications/unread-count'])
      await request(url).get(path).expect(401);
    for (const path of [
      '/notifications/read-all',
      `/notifications/${randomUUID()}/read`,
    ])
      await request(url).patch(path).expect(401);
    for (const query of [
      'limit=0',
      'limit=51',
      'limit=abc',
      'cursor=bad',
      `cursor=${randomUUID()}`,
      'userId=someone',
    ])
      await request(url)
        .get(`/notifications?${query}`)
        .auth(token, { type: 'bearer' })
        .expect(400);
    await request(url)
      .patch('/notifications/bad/read')
      .auth(token, { type: 'bearer' })
      .expect(400);
    await request(url)
      .post('/notifications')
      .auth(token, { type: 'bearer' })
      .expect(404);
  });
  it('paginates deterministically without leaking private recipients or metadata fields', async () => {
    const createdAt = new Date('2026-01-01');
    const ids = [randomUUID(), randomUUID(), randomUUID()].sort().reverse();
    await prisma.notification.createMany({
      data: ids.map((id) => ({
        id,
        userId,
        type: 'SYSTEM',
        title: 'Title',
        body: 'Body',
        createdAt,
        metadata: { nested: { sessionId: 'x' } },
      })),
    });
    const foreign = await notify(otherId);
    const first = await request(url)
      .get('/notifications?limit=2')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(
      ids.slice(0, 2),
    );
    expect(first.body.items[0]).not.toHaveProperty('userId');
    expect(first.body.items[0].metadata).toEqual({
      nested: { sessionId: 'x' },
    });
    const second = await request(url)
      .get(`/notifications?limit=2&cursor=${first.body.nextCursor}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(second.body.items.map((item: { id: string }) => item.id)).toEqual(
      ids.slice(2),
    );
    expect(second.body).toMatchObject({ hasMore: false, nextCursor: null });
    await request(url)
      .get(`/notifications?cursor=${foreign.id}`)
      .auth(token, { type: 'bearer' })
      .expect(400);
  });
  it('enforces ownership and preserves first-read time under concurrent read requests', async () => {
    const saved = await notify();
    await request(url)
      .patch(`/notifications/${saved.id}/read`)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    const reads = await Promise.all(
      [1, 2, 3].map(() =>
        request(url)
          .patch(`/notifications/${saved.id}/read`)
          .auth(token, { type: 'bearer' })
          .expect(200),
      ),
    );
    expect(new Set(reads.map((result) => result.body.readAt)).size).toBe(1);
    expect(
      (
        await request(url)
          .get('/notifications/unread-count')
          .auth(token, { type: 'bearer' })
      ).body,
    ).toEqual({ unreadCount: 0 });
  });
  it('returns the persisted UTC read time for individual and bulk reads', async () => {
    const first = await notify();
    const second = await notify();
    const databaseTime = async () => {
      const [row] = await prisma.$queryRaw<
        { now: Date }[]
      >`SELECT (statement_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS now`;
      return row.now.getTime();
    };
    const before = await databaseTime();
    const single = await notifications.read(userId, first.id);
    const bulk = await notifications.readAll(userId);
    const after = await databaseTime();

    for (const [id, readAt] of [
      [first.id, single.readAt],
      [second.id, bulk.readAt],
    ] as const) {
      const saved = await prisma.notification.findUniqueOrThrow({
        where: { id },
      });
      expect(saved.readAt).toEqual(readAt);
      expect(readAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(readAt.getTime()).toBeLessThanOrEqual(after);
    }
  });
  it('read-all leaves other users and subsequently created notifications unread', async () => {
    await notify();
    await notify(otherId);
    await request(url)
      .patch('/notifications/read-all')
      .auth(token, { type: 'bearer' })
      .expect(200);
    await notify();
    expect(await notifications.unreadCount(userId)).toEqual({ unreadCount: 1 });
    expect(await notifications.unreadCount(otherId)).toEqual({
      unreadCount: 1,
    });
  });
  it('does not mark notifications inserted while read-all is waiting on a row lock', async () => {
    const existing = await notify();
    let unlock!: () => void;
    let locked!: () => void;
    const lockReady = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const holding = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM notifications WHERE id = ${existing.id} FOR UPDATE`;
        locked();
        await release;
      },
      { timeout: 10000 },
    );
    let reading: ReturnType<typeof notifications.readAll> | undefined;
    let arrivingId: string | undefined;
    try {
      await lockReady;
      reading = notifications.readAll(userId);
      await expect
        .poll(async () => {
          const rows = await prisma.$queryRaw<
            { count: number }[]
          >`SELECT COUNT(*)::int AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%WITH updated AS%'`;
          return rows[0].count;
        })
        .toBeGreaterThan(0);
      arrivingId = (await notify()).id;
    } finally {
      unlock();
      await holding;
      await reading;
    }
    expect(
      (
        await prisma.notification.findUniqueOrThrow({
          where: { id: existing.id },
        })
      ).readAt,
    ).not.toBeNull();
    expect(
      (
        await prisma.notification.findUniqueOrThrow({
          where: { id: arrivingId! },
        })
      ).readAt,
    ).toBeNull();
  });

  it('broadcasts creation and read state to both recipient tabs, never another user', async () => {
    const [tab1, tab2, other] = await Promise.all([
      connect(token),
      connect(token),
      connect(otherToken),
    ]);
    const leaked: unknown[] = [];
    for (const event of [
      'notificationCreated',
      'notificationRead',
      'notificationsReadAll',
    ])
      other.on(event, (payload) => leaked.push(payload));
    const received = [tab1, tab2].map(
      (socket) =>
        new Promise<{ id: string }>((resolve) =>
          socket.once('notificationCreated', resolve),
        ),
    );
    const saved = await notify();
    expect((await Promise.all(received)).map((item) => item.id)).toEqual([
      saved.id,
      saved.id,
    ]);
    const reads = [tab1, tab2].map(
      (socket) =>
        new Promise<{ notificationId: string }>((resolve) =>
          socket.once('notificationRead', resolve),
        ),
    );
    await notifications.read(userId, saved.id);
    expect(
      (await Promise.all(reads)).map((item) => item.notificationId),
    ).toEqual([saved.id, saved.id]);
    const all = [tab1, tab2].map(
      (socket) =>
        new Promise((resolve) => socket.once('notificationsReadAll', resolve)),
    );
    await notifications.readAll(userId);
    await Promise.all(all);
    expect(leaked).toEqual([]);
    [tab1, tab2, other].forEach((socket) => socket.disconnect());
    await notify();
    expect(
      (await notifications.list(userId, { limit: 20 })).items,
    ).toHaveLength(2);
  });
});
