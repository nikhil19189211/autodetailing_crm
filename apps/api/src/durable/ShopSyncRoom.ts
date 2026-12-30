import type { SyncEvent } from '@crm/shared';
import type { Env } from '../types';

interface SocketAttachment {
  scope: 'shop' | 'tracker';
  publicToken?: string;
}

/**
 * Durable Object room per business using WebSocket Hibernation API.
 * Idle connected Web/Mobile/Desktop/Customer clients consume zero compute duration.
 */
export class ShopSyncRoom implements DurableObject {
  private ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/broadcast') {
      const event = (await request.json()) as SyncEvent;
      const payload = JSON.stringify(event);
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as SocketAttachment | null;
        if (attachment?.scope === 'tracker') {
          // Customer tracker sockets only receive updates for their specific public_token.
          if (!event.public_token || attachment.publicToken !== event.public_token) {
            continue;
          }
        }
        try {
          ws.send(payload);
        } catch {
          // Ignore closed socket; runtime cleans up via webSocketClose
        }
      }
      return new Response('ok', { status: 200 });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const scope = url.searchParams.get('scope') === 'tracker' ? 'tracker' : 'shop';
    const publicToken = url.searchParams.get('public_token') ?? undefined;

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ scope, publicToken } satisfies SocketAttachment);
    server.send(JSON.stringify({ type: 'connected', ts: Date.now() } satisfies SyncEvent));

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (message === 'ping') {
      ws.send('pong');
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }
  }
}

export async function broadcastSyncEvent(
  env: Env,
  businessId: string,
  event: Omit<SyncEvent, 'ts'>,
): Promise<void> {
  if (!env.SYNC_ROOM) return;
  try {
    const id = env.SYNC_ROOM.idFromName(businessId);
    const stub = env.SYNC_ROOM.get(id);
    await stub.fetch('https://sync.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...event, ts: Date.now() } satisfies SyncEvent),
    });
  } catch (err) {
    console.error('Sync broadcast failed:', err instanceof Error ? err.message : 'unknown');
  }
}
