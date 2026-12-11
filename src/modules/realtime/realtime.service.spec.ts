import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';
import { RealtimeService } from './realtime.service.js';

describe('RealtimeService', () => {
  it('targets the union of the participants personal rooms, including sender tabs', () => {
    const emit = vi.fn();
    const to = vi.fn().mockReturnValue({ emit });
    const service = new RealtimeService();
    service.initialize({ to } as unknown as Server);
    service.emitToUsers(['a', 'b'], 'messageCreated', { id: 'message' });
    expect(to).toHaveBeenCalledWith(['user:a', 'user:b']);
    expect(emit).toHaveBeenCalledWith('messageCreated', { id: 'message' });
  });
});
