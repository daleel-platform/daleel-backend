// oxlint-disable typescript/unbound-method -- Socket methods are mock functions in these fixtures.
import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessagingGateway } from './messaging.gateway.js';
import { MessagesService } from './messages.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { WsJwtGuard, type AuthenticatedSocket } from './guards/ws-jwt.guard.js';

function socket(): AuthenticatedSocket {
  return {
    id: 'socket-a',
    connected: true,
    data: {},
    handshake: { auth: { token: 'access-token' }, headers: {} },
    join: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  } as unknown as AuthenticatedSocket;
}
function setup(payload: Record<string, unknown>) {
  const jwt = { verifyAsync: vi.fn().mockResolvedValue(payload) };
  const config = { getOrThrow: vi.fn().mockReturnValue('secret') };
  const gateway = new MessagingGateway(
    new RealtimeService(),
    {} as MessagesService,
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
  );
  const guard = new WsJwtGuard(
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
  );
  return { gateway, guard, jwt };
}
const context = (client: AuthenticatedSocket) =>
  ({ switchToWs: () => ({ getClient: () => client }) }) as ExecutionContext;
afterEach(() => vi.useRealTimers());

describe('Personal messaging connection', () => {
  it('joins only the verified personal room and removes expired connections', async () => {
    vi.useFakeTimers();
    const { gateway } = setup({
      sub: 'user-a',
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    const client = socket();
    client.handshake.auth.userId = 'another-user';
    await gateway.handleConnection(client);
    expect(client.join).toHaveBeenCalledExactlyOnceWith('user:user-a');
    expect(client.data.user?.id).toBe('user-a');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    gateway.handleDisconnect(client);
  });
  it('rejects invalid credentials without joining a room', async () => {
    const { gateway, jwt } = setup({});
    jwt.verifyAsync.mockRejectedValue(new Error('invalid'));
    const client = socket();
    await gateway.handleConnection(client);
    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
  it('revalidates each event even when a user was cached during the handshake', async () => {
    const { guard, jwt } = setup({ sub: 'user-a' });
    const client = socket();
    client.data.user = { id: 'user-a' };
    expect(await guard.canActivate(context(client))).toBe(true);
    jwt.verifyAsync.mockRejectedValue(new Error('expired'));
    await expect(guard.canActivate(context(client))).rejects.toThrow('expired');
    expect(jwt.verifyAsync).toHaveBeenCalledTimes(2);
    expect(client.emit).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ statusCode: 401 }),
    );
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
  it('does not accept a different identity on an existing personal connection', async () => {
    const { guard } = setup({ sub: 'user-b' });
    const client = socket();
    client.data.user = { id: 'user-a' };
    await expect(guard.canActivate(context(client))).rejects.toThrow();
  });
  it('has no client-controlled conversation room handlers', () => {
    const { gateway } = setup({});
    expect('handleJoinConversation' in gateway).toBe(false);
    expect('handleLeaveConversation' in gateway).toBe(false);
  });
});
