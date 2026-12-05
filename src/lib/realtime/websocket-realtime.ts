// WebSocket realtime client for Veyra
// Connects to the custom WebSocket server for real-time updates

export interface WebSocketMessage {
  type: 'db-change' | 'connected' | 'subscribed' | 'unsubscribed' | 'pong'
    | 'presence-sync' | 'broadcast';
  topic?: string;
  channel?: string;
  event?: string;
  payload?: any;
  presences?: Array<Record<string, any>>;
  timestamp?: number;
}

export interface WebSocketClientOptions {
  url: string;
  // Fetches a short-lived per-user ticket from the API before each connect
  // (and reconnect). Veyra's own WS hub verifies it and binds the socket to
  // that user.
  ticketProvider?: () => Promise<string | null>;
  // Legacy shared secret for the shanbase/postgresql relay, which still
  // authenticates with a static ?token=. Both params are sent when present —
  // each relay ignores the one it doesn't use.
  token?: string;
  userId?: string;
  onMessage?: (message: WebSocketMessage) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onError?: (error: Event) => void;
  reconnectInterval?: number;
  maxReconnectAttempts?: number;
}

export class VeyraWebSocketClient {
  private ws: WebSocket | null = null;
  private url: string;
  private ticketProvider?: () => Promise<string | null>;
  private token?: string;
  private userId?: string;
  private onMessage?: (message: WebSocketMessage) => void;
  private onConnect?: () => void;
  private onDisconnect?: () => void;
  private onError?: (error: Event) => void;
  private reconnectInterval: number;
  private maxReconnectAttempts: number;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private isConnecting = false;
  private shouldReconnect = true;

  constructor(options: WebSocketClientOptions) {
    this.url = options.url;
    this.ticketProvider = options.ticketProvider;
    this.token = options.token;
    this.userId = options.userId;
    this.onMessage = options.onMessage;
    this.onConnect = options.onConnect;
    this.onDisconnect = options.onDisconnect;
    this.onError = options.onError;
    this.reconnectInterval = options.reconnectInterval || 5000;
    this.maxReconnectAttempts = options.maxReconnectAttempts || 10;
  }

  connect(): void {
    if (this.isConnecting || this.ws?.readyState === WebSocket.OPEN) {
      return;
    }

    this.isConnecting = true;
    this.shouldReconnect = true;
    void this.openSocket();
  }

  private async openSocket(): Promise<void> {
    // A fresh ticket per (re)connect keeps long-lived sessions authorized and
    // binds the socket to whoever is signed in right now.
    let ticket: string | null = null;
    try {
      ticket = this.ticketProvider ? await this.ticketProvider() : null;
    } catch {
      ticket = null;
    }
    if (!this.shouldReconnect) {
      this.isConnecting = false;
      return;
    }
    // Either credential is enough: our hub needs the ticket, the
    // postgresql relay only needs the static token.
    if (!ticket && !this.token) {
      this.isConnecting = false;
      this.scheduleReconnect();
      return;
    }

    try {
      const url = new URL(this.url);
      if (ticket) url.searchParams.set('ticket', ticket);
      if (this.token) url.searchParams.set('token', this.token);
      if (this.userId) url.searchParams.set('user_id', this.userId);

      this.ws = new WebSocket(url.toString());

      this.ws.onopen = () => {
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.startPing();
        this.onConnect?.();
      };

      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as WebSocketMessage;
          this.onMessage?.(message);
        } catch (error) {
          console.error('Error parsing WebSocket message:', error);
        }
      };

      this.ws.onclose = (event) => {
        this.isConnecting = false;
        this.stopPing();

        // Only surface a disconnect when the socket is really going away —
        // a transient drop that scheduleReconnect will retry must not flip
        // callers into their permanent fallback path.
        if (this.shouldReconnect && event.code !== 1000) {
          this.scheduleReconnect();
        } else {
          this.onDisconnect?.();
        }
      };

      this.ws.onerror = (error) => {
        // Fires on every transient reconnect attempt — warn, don't error.
        console.warn('WebSocket error:', error);
        this.onError?.(error);
      };
    } catch (error) {
      console.error('Error creating WebSocket:', error);
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.stopPing();

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      // Intentional close: detach handlers first so onclose doesn't report a
      // disconnect (callers like setMariaDbRealtimeUserId reconnect right
      // after and must not trip the permanent Supabase fallback).
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.close(1000, 'Client disconnect');
      this.ws = null;
    }
  }

  subscribe(topic: string, meta?: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'subscribe', topic, ...meta }));
    }
  }

  unsubscribe(topic: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'unsubscribe', topic }));
    }
  }

  presenceJoin(channel: string, state: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'presence-join', channel, state }));
    }
  }

  presenceUpdate(channel: string, state: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'presence-update', channel, state }));
    }
  }

  presenceLeave(channel: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'presence-leave', channel }));
    }
  }

  broadcast(topic: string, event: string, payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'broadcast', topic, event, payload }));
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.warn('Max reconnection attempts reached');
      // Surface as a disconnect so callers can fall back to Supabase Realtime
      // instead of sitting on dead mock channels forever.
      this.onDisconnect?.();
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(this.reconnectInterval * Math.pow(2, this.reconnectAttempts - 1), 30000);

    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 30000); // Ping every 30 seconds
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

// Singleton instance for the app
let wsClient: VeyraWebSocketClient | null = null;

export function getWebSocketClient(): VeyraWebSocketClient | null {
  return wsClient;
}

export function initWebSocketClient(options: WebSocketClientOptions): VeyraWebSocketClient {
  if (wsClient) {
    wsClient.disconnect();
  }
  wsClient = new VeyraWebSocketClient(options);
  wsClient.connect();
  return wsClient;
}

export function disconnectWebSocketClient(): void {
  if (wsClient) {
    wsClient.disconnect();
    wsClient = null;
  }
}
