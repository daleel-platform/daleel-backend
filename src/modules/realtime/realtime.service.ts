import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

@Injectable()
export class RealtimeService {
  private server?: Server;

  initialize(server: Server): void {
    this.server = server;
  }

  emitToUsers(
    userIds: readonly string[],
    event: string,
    payload: unknown,
  ): void {
    this.server?.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
  }
}
