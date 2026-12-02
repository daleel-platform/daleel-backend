import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveKitService } from './livekit.service.js';

const { mockCreateRoom, roomServiceClientConstructorSpy } = vi.hoisted(() => ({
  mockCreateRoom: vi.fn(),
  roomServiceClientConstructorSpy: vi.fn(),
}));

vi.mock('livekit-server-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('livekit-server-sdk')>();

  class MockRoomServiceClient {
    constructor(url: string, apiKey?: string, apiSecret?: string) {
      roomServiceClientConstructorSpy(url, apiKey, apiSecret);
    }

    createRoom = mockCreateRoom;
  }

  return {
    ...actual,
    RoomServiceClient: MockRoomServiceClient,
  };
});

describe('LiveKitService', () => {
  const defaultApiKey = 'devkey';
  const defaultApiSecret = 'local-dev-only-livekit-secret-32-chars';

  let envValues: Record<string, string | undefined>;
  let service: LiveKitService;

  async function createService(
    overrides: Record<string, string | undefined> = {},
  ): Promise<LiveKitService> {
    envValues = {
      LIVEKIT_URL: 'ws://localhost:7880',
      LIVEKIT_API_KEY: defaultApiKey,
      LIVEKIT_API_SECRET: defaultApiSecret,
      ...overrides,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LiveKitService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) => envValues[key]),
          },
        },
      ],
    }).compile();

    return module.get<LiveKitService>(LiveKitService);
  }

  async function signWebhookPayload(
    payload: Record<string, unknown>,
    apiKey: string,
    apiSecret: string,
  ): Promise<{ rawBody: string; authHeader: string }> {
    const rawBody = JSON.stringify(payload);
    const sha256 = createHash('sha256')
      .update(rawBody, 'utf8')
      .digest('base64');
    const token = new AccessToken(apiKey, apiSecret);
    token.sha256 = sha256;
    const authHeader = await token.toJwt();
    return { rawBody, authHeader };
  }

  beforeEach(async () => {
    mockCreateRoom.mockReset().mockResolvedValue({});
    roomServiceClientConstructorSpy.mockReset();
    service = await createService();
  });

  describe('getClientUrl', () => {
    it('returns the configured LIVEKIT_URL', () => {
      expect(service.getClientUrl()).toBe('ws://localhost:7880');
    });

    it('throws ServiceUnavailableException when LiveKit env vars are missing', async () => {
      const unconfigured = await createService({
        LIVEKIT_URL: undefined,
        LIVEKIT_API_KEY: undefined,
        LIVEKIT_API_SECRET: undefined,
      });

      expect(() => unconfigured.getClientUrl()).toThrow(
        ServiceUnavailableException,
      );
    });
  });

  describe('ensureRoom', () => {
    it('converts ws:// to http:// and creates the room with maxParticipants', async () => {
      await service.ensureRoom('meeting-room-1', 2);

      expect(roomServiceClientConstructorSpy).toHaveBeenCalledWith(
        'http://localhost:7880',
        defaultApiKey,
        defaultApiSecret,
      );
      expect(mockCreateRoom).toHaveBeenCalledWith({
        name: 'meeting-room-1',
        maxParticipants: 2,
      });
    });

    it('converts wss:// to https:// and reuses the RoomServiceClient instance', async () => {
      const tlsService = await createService({
        LIVEKIT_URL: 'wss://daleel.livekit.cloud',
      });

      await tlsService.ensureRoom('meeting-room-a', 2);
      await tlsService.ensureRoom('meeting-room-b', 2);

      expect(roomServiceClientConstructorSpy).toHaveBeenCalledTimes(1);
      expect(roomServiceClientConstructorSpy).toHaveBeenCalledWith(
        'https://daleel.livekit.cloud',
        defaultApiKey,
        defaultApiSecret,
      );
      expect(mockCreateRoom).toHaveBeenCalledTimes(2);
    });

    it('propagates RoomServiceClient errors and throws ServiceUnavailableException when unconfigured', async () => {
      mockCreateRoom.mockRejectedValueOnce(new Error('LiveKit unavailable'));

      await expect(service.ensureRoom('meeting-room-1', 2)).rejects.toThrow(
        'LiveKit unavailable',
      );

      const unconfigured = await createService({
        LIVEKIT_API_SECRET: undefined,
      });
      await expect(
        unconfigured.ensureRoom('meeting-room-1', 2),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('createParticipantToken', () => {
    it('mints a real JWT with scoped audio/screen-share grants and TTL', async () => {
      const jwt = await service.createParticipantToken({
        roomName: 'meeting-room-1',
        identity: 'user-123',
        name: 'Mentor One',
        ttlSeconds: 300,
      });

      const verifier = new TokenVerifier(defaultApiKey, defaultApiSecret);
      const claims = await verifier.verify(jwt);

      expect(claims.sub).toBe('user-123');
      expect(claims.name).toBe('Mentor One');
      expect(claims.video).toMatchObject({
        roomJoin: true,
        room: 'meeting-room-1',
        canPublish: true,
        canSubscribe: true,
        canPublishSources: ['microphone', 'screen_share', 'screen_share_audio'],
      });
      expect(claims.exp).toBeDefined();
      expect(claims.nbf).toBeDefined();
      expect(claims.exp! - claims.nbf!).toBe(300);
    });

    it('throws ServiceUnavailableException when unconfigured', async () => {
      const unconfigured = await createService({ LIVEKIT_API_KEY: undefined });

      await expect(
        unconfigured.createParticipantToken({
          roomName: 'meeting-room-1',
          identity: 'user-123',
          name: 'Mentor One',
          ttlSeconds: 300,
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('verifyWebhook', () => {
    it('verifies a real signed webhook payload and returns the event', async () => {
      const { rawBody, authHeader } = await signWebhookPayload(
        { event: 'room_started', room: { name: 'meeting-room-1' } },
        defaultApiKey,
        defaultApiSecret,
      );

      const event = await service.verifyWebhook(rawBody, authHeader);

      expect(event.event).toBe('room_started');
      expect(event.room?.name).toBe('meeting-room-1');
    });

    it('rejects an invalid signature or tampered payload', async () => {
      const { rawBody, authHeader } = await signWebhookPayload(
        { event: 'room_started', room: { name: 'meeting-room-1' } },
        defaultApiKey,
        'wrong-secret-that-must-fail-verification-32',
      );

      await expect(
        service.verifyWebhook(rawBody, authHeader),
      ).rejects.toThrow();

      const validSigned = await signWebhookPayload(
        { event: 'room_started', room: { name: 'meeting-room-1' } },
        defaultApiKey,
        defaultApiSecret,
      );

      await expect(
        service.verifyWebhook(
          JSON.stringify({ event: 'room_finished', room: { name: 'other' } }),
          validSigned.authHeader,
        ),
      ).rejects.toThrow();
    });

    it('throws ServiceUnavailableException when unconfigured', async () => {
      const unconfigured = await createService({ LIVEKIT_URL: undefined });

      await expect(
        unconfigured.verifyWebhook('{}', 'Bearer invalid'),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });
});
