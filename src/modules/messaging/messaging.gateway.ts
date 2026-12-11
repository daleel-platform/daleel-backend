import {
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { RealtimeService } from '../realtime/realtime.service.js';
import { DeleteMessageDto } from './dto/delete-message.dto.js';
import { EditMessageDto } from './dto/edit-message.dto.js';
import { MessageResponseDto } from './dto/message-response.dto.js';
import { ReplyMessageDto } from './dto/reply-message.dto.js';
import { SendMessageDto } from './dto/send-message.dto.js';
import { WsAllExceptionsFilter } from './filters/ws-all-exceptions.filter.js';
import { WsJwtGuard } from './guards/ws-jwt.guard.js';
import type { AuthenticatedSocket } from './guards/ws-jwt.guard.js';
import { MessagesService } from './messages.service.js';

const corsOriginEnv = process.env.CORS_ORIGIN;
const gatewayCorsOrigin = corsOriginEnv
  ? corsOriginEnv.split(',').map((o) => o.trim())
  : true;

@WebSocketGateway({
  cors: {
    origin: gatewayCorsOrigin,
    credentials: true,
  },
})
@UseGuards(WsJwtGuard)
@UseFilters(new WsAllExceptionsFilter())
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class MessagingGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit
{
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly realtime: RealtimeService,
    private readonly messagesService: MessagesService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  private readonly expiryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  afterInit(server: Server): void {
    this.realtime.initialize(server);
  }

  /**
   * Validates JWT token on initial handshake. Rejects unauthenticated connections immediately.
   */
  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    try {
      const token = this.extractHandshakeToken(client);
      if (!token) {
        client.emit('error', {
          status: 'error',
          statusCode: 401,
          message: 'Unauthorized: Missing token',
        });
        client.disconnect(true);
        return;
      }

      const secret = this.configService.getOrThrow<string>('JWT_SECRET');
      const payload = await this.jwtService.verifyAsync<
        Record<string, unknown>
      >(token, { secret });

      if (
        typeof payload !== 'object' ||
        payload === null ||
        typeof payload.sub !== 'string' ||
        payload.sub.length === 0 ||
        typeof payload.exp !== 'number' ||
        payload.exp * 1000 <= Date.now()
      ) {
        client.emit('error', {
          status: 'error',
          statusCode: 401,
          message: 'Unauthorized: Invalid token payload',
        });
        client.disconnect(true);
        return;
      }

      if (!client.connected) return;
      client.data = { ...client.data, user: { id: payload.sub } };
      await client.join(`user:${payload.sub}`);
      if (!client.connected) return;
      const expire = () => {
        const remaining = (payload.exp as number) * 1000 - Date.now();
        if (remaining > 0) {
          const timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
          timer.unref();
          this.expiryTimers.set(client.id, timer);
          return;
        }
        client.emit('error', {
          statusCode: 401,
          message: 'Access token expired',
        });
        client.disconnect(true);
      };
      expire();
    } catch {
      client.emit('error', {
        status: 'error',
        statusCode: 401,
        message: 'Unauthorized: Invalid or expired token',
      });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    clearTimeout(this.expiryTimers.get(client.id));
    this.expiryTimers.delete(client.id);
  }

  @SubscribeMessage('sendMessage')
  async handleSendMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() dto: SendMessageDto,
  ): Promise<MessageResponseDto> {
    const userId = this.getSocketUserId(client);
    const message = await this.messagesService.createMessage(userId, dto);

    return message;
  }

  /**
   * Explicit reply event; validates reply payload and delegates to sendMessage.
   */
  @SubscribeMessage('replyMessage')
  async handleReplyMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() dto: ReplyMessageDto,
  ): Promise<MessageResponseDto> {
    return this.handleSendMessage(client, dto);
  }

  /**
   * Edits message content and broadcasts updated message to room.
   */
  @SubscribeMessage('editMessage')
  async handleEditMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() dto: EditMessageDto,
  ): Promise<MessageResponseDto> {
    const userId = this.getSocketUserId(client);
    const updated = await this.messagesService.editMessage(userId, dto);

    return updated;
  }

  /**
   * Soft-deletes message and broadcasts deletion event to room.
   */
  @SubscribeMessage('deleteMessage')
  async handleDeleteMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() dto: DeleteMessageDto,
  ): Promise<MessageResponseDto> {
    const userId = this.getSocketUserId(client);
    const deleted = await this.messagesService.deleteMessage(userId, dto);

    return deleted;
  }

  private extractHandshakeToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.length > 0) {
      return authToken.startsWith('Bearer ')
        ? authToken.slice(7).trim()
        : authToken.trim();
    }

    const authHeader = client.handshake.headers?.authorization;
    if (typeof authHeader === 'string') {
      const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
      if (match) {
        return match[1];
      }
    }

    return null;
  }

  private getSocketUserId(client: AuthenticatedSocket): string {
    const userId = client.data?.user?.id;
    if (!userId) {
      throw new WsException('Unauthorized: Missing authenticated user');
    }
    return userId;
  }
}
