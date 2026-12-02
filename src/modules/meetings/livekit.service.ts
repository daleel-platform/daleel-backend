import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type WebhookEvent,
} from 'livekit-server-sdk';

export interface CreateParticipantTokenInput {
  readonly roomName: string;
  readonly identity: string;
  readonly name: string;
  readonly ttlSeconds: number;
}

interface LiveKitConfig {
  readonly url: string;
  readonly apiKey: string;
  readonly apiSecret: string;
}

@Injectable()
export class LiveKitService {
  private roomServiceClient: RoomServiceClient | null = null;
  private webhookReceiver: WebhookReceiver | null = null;

  constructor(private readonly configService: ConfigService) {}

  /**
   * Ensures the LiveKit room exists with the configured participant limit.
   */
  async ensureRoom(roomName: string, maxParticipants: number): Promise<void> {
    await this.getRoomServiceClient().createRoom({
      name: roomName,
      maxParticipants,
    });
  }

  /**
   * Mints a scoped LiveKit participant JWT allowing only audio and screen-share publishing.
   */
  async createParticipantToken(
    input: CreateParticipantTokenInput,
  ): Promise<string> {
    const { apiKey, apiSecret } = this.getConfig();
    const token = new AccessToken(apiKey, apiSecret, {
      identity: input.identity,
      name: input.name,
      ttl: input.ttlSeconds,
    });
    token.addGrant({
      roomJoin: true,
      room: input.roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishSources: [
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ],
    });
    return token.toJwt();
  }

  /**
   * Verifies a signed LiveKit webhook payload against the raw request body.
   */
  async verifyWebhook(
    rawBody: string,
    authHeader: string,
  ): Promise<WebhookEvent> {
    return this.getWebhookReceiver().receive(rawBody, authHeader);
  }

  /**
   * Returns the LiveKit client WebSocket URL for frontend connections.
   */
  getClientUrl(): string {
    return this.getConfig().url;
  }

  private getConfig(): LiveKitConfig {
    const url = this.configService.get<string>('LIVEKIT_URL');
    const apiKey = this.configService.get<string>('LIVEKIT_API_KEY');
    const apiSecret = this.configService.get<string>('LIVEKIT_API_SECRET');

    if (!url || !apiKey || !apiSecret) {
      throw new ServiceUnavailableException('LiveKit is not configured');
    }

    return { url, apiKey, apiSecret };
  }

  private getRoomServiceClient(): RoomServiceClient {
    if (!this.roomServiceClient) {
      const { url, apiKey, apiSecret } = this.getConfig();
      this.roomServiceClient = new RoomServiceClient(
        this.toHttpUrl(url),
        apiKey,
        apiSecret,
      );
    }
    return this.roomServiceClient;
  }

  private getWebhookReceiver(): WebhookReceiver {
    if (!this.webhookReceiver) {
      const { apiKey, apiSecret } = this.getConfig();
      this.webhookReceiver = new WebhookReceiver(apiKey, apiSecret);
    }
    return this.webhookReceiver;
  }

  private toHttpUrl(url: string): string {
    if (url.startsWith('ws://')) {
      return `http://${url.slice('ws://'.length)}`;
    }
    if (url.startsWith('wss://')) {
      return `https://${url.slice('wss://'.length)}`;
    }
    return url;
  }
}
