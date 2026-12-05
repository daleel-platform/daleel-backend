# Notifications (issue #21)

The notifications module persists platform alerts and emits events through the shared `RealtimeService` and the existing Socket.IO server. It does not create another gateway, connection, or event bus. Socket listeners provide the Observer pattern; backend features use an injected service with one-way dependencies.

## Setup

Apply migrations and generate the Prisma client before starting the backend:

```sh
pnpm prisma:migrate:deploy
pnpm prisma:generate
pnpm start:dev
```

No additional environment variables or external services are needed. The notification migration was authored as SQL because the local Prisma schema-engine process could not be spawned (EPERM); it was verified against an isolated PostgreSQL database.

## Creating alerts from backend features

Import `NotificationsModule` in the calling feature module and inject `NotificationsService` into its service. After the relevant business operation commits:

```ts
await this.notifications.notify({
  userId: mentorUserId,
  type: 'SESSION_BOOKED',
  title: 'New session booking',
  body: 'A mentee booked a session with you.',
  link: `/sessions/${sessionId}`,
  metadata: { sessionId },
});
```

Sessions, Reviews, and reminder scheduling do not exist in this backend yet. Their business-event integrations must be added with those modules. There is deliberately no public notification-creation endpoint. Metadata is returned to the recipient; never include secrets or unrelated private information. Links must be internal frontend routes.

Persistence errors reject the call and never emit an event. Live delivery errors are logged without the payload; the saved record remains available through REST. This is persisted-state recovery, not a durable event outbox or exactly-once delivery system. Callers should not retry an entire completed booking merely because notification creation failed.

## REST and events

All endpoints are JWT-protected and scoped to the authenticated user, under the existing API prefix:

- `GET /notifications?limit=20&cursor=<last-notification-id>`: `{ items, nextCursor, hasMore }`, maximum limit 50. Ordering is `createdAt DESC, id DESC`. Missing and foreign cursors both return 400.
- `GET /notifications/unread-count`: `{ unreadCount }`.
- `PATCH /notifications/:id/read`: `{ notificationId, readAt }`; missing and foreign IDs both return 404. Repeated calls preserve the first timestamp.
- `PATCH /notifications/read-all`: `{ readAt }`. One database statement marks the caller's unread rows visible to that statement. Later inserts remain unread.

The application wraps responses in its normal response envelope. The recipient's personal room receives `notificationCreated`, `notificationRead`, and `notificationsReadAll`. Recipient IDs are not included in the public notification DTO. Reading only updates that user's tabs.

The frontend refetches authoritative data after events instead of blindly incrementing/decrementing badges. It waits for pending fetches and follows with another fetch so a pre-event response cannot lose a notification. Reconnect uses the same synchronization. Chat messages remain separate.

## Verification

Unit tests: `pnpm test --configLoader native --pool threads`.

Integration tests: run `test/notifications.e2e-spec.ts` using the project's E2E configuration and a dedicated test database with migrations applied. Tests create uniquely named users and remove only their own records. They cover HTTP validation, authorization, tied-timestamp pagination, safe serialization, concurrent reads, read-all versus concurrent inserts, offline persistence, and delivery/read synchronization across two recipient sockets and an unrelated socket.

Frontend tests cover the bell, error/retry states, pagination, event deduplication, initial-fetch races, reconnect, read failure, and multi-tab read events. For manual verification, use two accounts and multiple tabs; confirm read synchronization, offline catch-up, mobile layout, Escape/focus behavior, and separation from Messages. No browser push, email/SMS, user preferences, or reminder scheduler is provided by this issue.
