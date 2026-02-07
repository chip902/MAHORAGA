# Real-Time WebSocket Price Streaming Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add persistent Alpaca WebSocket streaming through the Durable Object so the dashboard and trading agent both consume real-time prices.

**Architecture:** The Durable Object maintains two upstream WebSocket connections to Alpaca (stocks + crypto). An in-memory price cache is updated on every tick. Dashboard clients connect via a second WebSocket (`/agent/stream`) and receive filtered updates. The trading agent reads from the same cache with REST fallback.

**Tech Stack:** Cloudflare Durable Object WebSocket hibernation API, Alpaca streaming v2 (IEX) + v1beta3 (crypto), React hook with throttled state updates.

**Design doc:** `docs/plans/2026-02-07-realtime-websocket-streaming-design.md`

---

## Task 1: PriceState Types

**Files:**
- Modify: `src/providers/types.ts`
- Modify: `dashboard/src/types.ts`

**Step 1: Add backend PriceState type**

Add to the end of `src/providers/types.ts`:

```typescript
export interface PriceState {
  symbol: string;
  price: number;
  bid: number;
  ask: number;
  volume: number;
  change_pct: number;
  last_bar: Bar | null;
  updated_at: string;
}

export interface StreamSubscription {
  trades: string[];
  quotes: string[];
  bars: string[];
}
```

**Step 2: Add frontend PriceState type**

Add to the end of `dashboard/src/types.ts`:

```typescript
export interface PriceState {
  symbol: string
  price: number
  bid: number
  ask: number
  volume: number
  change_pct: number
  last_bar: { o: number; h: number; l: number; c: number; v: number; t: string } | null
  updated_at: string
}
```

**Step 3: Verify types compile**

Run: `npx tsc --noEmit && cd dashboard && npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add src/providers/types.ts dashboard/src/types.ts
git commit -m "feat: add PriceState types for WebSocket streaming"
```

---

## Task 2: AlpacaStreamManager

**Files:**
- Create: `src/providers/alpaca/stream.ts`
- Modify: `src/providers/alpaca/index.ts`

**Step 1: Create the stream manager**

Create `src/providers/alpaca/stream.ts`:

```typescript
import type { Bar, PriceState } from "../types";

export interface AlpacaStreamConfig {
  apiKey: string;
  apiSecret: string;
  paper: boolean;
}

type StreamMessageHandler = (symbol: string, priceState: PriceState) => void;

interface AlpacaStreamConnection {
  ws: WebSocket | null;
  endpoint: string;
  subscribedSymbols: Set<string>;
  reconnectAttempts: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
}

export class AlpacaStreamManager {
  private config: AlpacaStreamConfig;
  private stockConn: AlpacaStreamConnection;
  private cryptoConn: AlpacaStreamConnection;
  private priceCache: Map<string, PriceState> = new Map();
  private onUpdate: StreamMessageHandler | null = null;
  private started = false;

  constructor(config: AlpacaStreamConfig) {
    this.config = config;
    this.stockConn = {
      ws: null,
      endpoint: "wss://stream.data.alpaca.markets/v2/iex",
      subscribedSymbols: new Set(),
      reconnectAttempts: 0,
      reconnectTimer: null,
    };
    this.cryptoConn = {
      ws: null,
      endpoint: "wss://stream.data.alpaca.markets/v1beta3/crypto/us",
      subscribedSymbols: new Set(),
      reconnectAttempts: 0,
      reconnectTimer: null,
    };
  }

  setUpdateHandler(handler: StreamMessageHandler): void {
    this.onUpdate = handler;
  }

  getPrice(symbol: string): PriceState | null {
    return this.priceCache.get(symbol) || null;
  }

  getAllPrices(): Record<string, PriceState> {
    const result: Record<string, PriceState> = {};
    for (const [symbol, state] of this.priceCache) {
      result[symbol] = state;
    }
    return result;
  }

  isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.connectStream(this.stockConn);
    this.connectStream(this.cryptoConn);
  }

  stop(): void {
    this.started = false;
    this.closeStream(this.stockConn);
    this.closeStream(this.cryptoConn);
  }

  subscribe(symbols: string[]): void {
    const stockSymbols: string[] = [];
    const cryptoSymbols: string[] = [];

    for (const sym of symbols) {
      if (this.isCrypto(sym)) {
        if (!this.cryptoConn.subscribedSymbols.has(sym)) {
          cryptoSymbols.push(sym);
          this.cryptoConn.subscribedSymbols.add(sym);
        }
      } else {
        if (!this.stockConn.subscribedSymbols.has(sym)) {
          stockSymbols.push(sym);
          this.stockConn.subscribedSymbols.add(sym);
        }
      }
    }

    if (stockSymbols.length > 0) this.sendSubscribe(this.stockConn, stockSymbols);
    if (cryptoSymbols.length > 0) this.sendSubscribe(this.cryptoConn, cryptoSymbols);
  }

  unsubscribe(symbols: string[]): void {
    const stockSymbols: string[] = [];
    const cryptoSymbols: string[] = [];

    for (const sym of symbols) {
      if (this.isCrypto(sym)) {
        if (this.cryptoConn.subscribedSymbols.has(sym)) {
          cryptoSymbols.push(sym);
          this.cryptoConn.subscribedSymbols.delete(sym);
        }
      } else {
        if (this.stockConn.subscribedSymbols.has(sym)) {
          stockSymbols.push(sym);
          this.stockConn.subscribedSymbols.delete(sym);
        }
      }
    }

    if (stockSymbols.length > 0) this.sendUnsubscribe(this.stockConn, stockSymbols);
    if (cryptoSymbols.length > 0) this.sendUnsubscribe(this.cryptoConn, cryptoSymbols);
  }

  getSubscribedSymbols(): string[] {
    return [
      ...this.stockConn.subscribedSymbols,
      ...this.cryptoConn.subscribedSymbols,
    ];
  }

  private isCrypto(symbol: string): boolean {
    return symbol.includes("/");
  }

  private connectStream(conn: AlpacaStreamConnection): void {
    try {
      const ws = new WebSocket(conn.endpoint);

      ws.addEventListener("open", () => {
        console.log(`[AlpacaStream] Connected to ${conn.endpoint}`);
        conn.reconnectAttempts = 0;
        this.sendAuth(ws);
      });

      ws.addEventListener("message", (event) => {
        this.handleMessage(conn, event.data as string);
      });

      ws.addEventListener("close", () => {
        console.log(`[AlpacaStream] Disconnected from ${conn.endpoint}`);
        conn.ws = null;
        if (this.started) this.scheduleReconnect(conn);
      });

      ws.addEventListener("error", (err) => {
        console.error(`[AlpacaStream] Error on ${conn.endpoint}:`, err);
      });

      conn.ws = ws;
    } catch (error) {
      console.error(`[AlpacaStream] Failed to connect to ${conn.endpoint}:`, error);
      if (this.started) this.scheduleReconnect(conn);
    }
  }

  private closeStream(conn: AlpacaStreamConnection): void {
    if (conn.reconnectTimer) {
      clearTimeout(conn.reconnectTimer);
      conn.reconnectTimer = null;
    }
    if (conn.ws) {
      conn.ws.close();
      conn.ws = null;
    }
  }

  private scheduleReconnect(conn: AlpacaStreamConnection): void {
    const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempts), 30000);
    conn.reconnectAttempts++;
    console.log(`[AlpacaStream] Reconnecting to ${conn.endpoint} in ${delay}ms (attempt ${conn.reconnectAttempts})`);
    conn.reconnectTimer = setTimeout(() => {
      conn.reconnectTimer = null;
      this.connectStream(conn);
    }, delay);
  }

  private sendAuth(ws: WebSocket): void {
    ws.send(JSON.stringify({
      action: "auth",
      key: this.config.apiKey,
      secret: this.config.apiSecret,
    }));
  }

  private sendSubscribe(conn: AlpacaStreamConnection, symbols: string[]): void {
    if (!conn.ws || conn.ws.readyState !== WebSocket.OPEN) return;
    conn.ws.send(JSON.stringify({
      action: "subscribe",
      trades: symbols,
      quotes: symbols,
      bars: symbols,
    }));
  }

  private sendUnsubscribe(conn: AlpacaStreamConnection, symbols: string[]): void {
    if (!conn.ws || conn.ws.readyState !== WebSocket.OPEN) return;
    conn.ws.send(JSON.stringify({
      action: "unsubscribe",
      trades: symbols,
      quotes: symbols,
      bars: symbols,
    }));
  }

  private handleMessage(conn: AlpacaStreamConnection, raw: string): void {
    let messages: unknown[];
    try {
      messages = JSON.parse(raw);
    } catch {
      return;
    }

    if (!Array.isArray(messages)) return;

    for (const msg of messages as Array<Record<string, unknown>>) {
      const type = msg.T as string;

      if (type === "success" && msg.msg === "authenticated") {
        console.log(`[AlpacaStream] Authenticated on ${conn.endpoint}`);
        // Resubscribe to all symbols after auth
        const symbols = [...conn.subscribedSymbols];
        if (symbols.length > 0) this.sendSubscribe(conn, symbols);
        continue;
      }

      if (type === "error") {
        console.error(`[AlpacaStream] Error:`, msg);
        continue;
      }

      if (type === "subscription") {
        continue;
      }

      const symbol = msg.S as string;
      if (!symbol) continue;

      const existing = this.priceCache.get(symbol) || {
        symbol,
        price: 0,
        bid: 0,
        ask: 0,
        volume: 0,
        change_pct: 0,
        last_bar: null,
        updated_at: new Date().toISOString(),
      };

      if (type === "t") {
        // Trade
        existing.price = msg.p as number;
        existing.updated_at = (msg.t as string) || new Date().toISOString();
      } else if (type === "q") {
        // Quote
        existing.bid = msg.bp as number;
        existing.ask = msg.ap as number;
      } else if (type === "b") {
        // Bar
        const bar: Bar = {
          t: msg.t as string,
          o: msg.o as number,
          h: msg.h as number,
          l: msg.l as number,
          c: msg.c as number,
          v: msg.v as number,
          n: msg.n as number || 0,
          vw: msg.vw as number || 0,
        };
        existing.last_bar = bar;
        existing.volume = bar.v;
      } else {
        continue;
      }

      this.priceCache.set(symbol, existing);

      if (this.onUpdate) {
        this.onUpdate(symbol, existing);
      }
    }
  }
}
```

**Step 2: Export from index**

Add to the end of `src/providers/alpaca/index.ts`:

```typescript
export { AlpacaStreamManager } from "./stream";
export type { AlpacaStreamConfig } from "./stream";
```

**Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 4: Run Biome**

Run: `npm run check`
Expected: No errors. If formatting issues, run `npm run check:fix`.

**Step 5: Commit**

```bash
git add src/providers/alpaca/stream.ts src/providers/alpaca/index.ts
git commit -m "feat: add AlpacaStreamManager for real-time WebSocket streaming"
```

---

## Task 3: Durable Object WebSocket Hibernation + Stream Route

**Files:**
- Modify: `src/durable-objects/mahoraga-harness.ts`

This task adds: `this.streamManager` property, the `/stream` WebSocket upgrade route, hibernation handlers, and price broadcasting to dashboard clients.

**Step 1: Add streamManager property and initialization**

After the existing property declarations at the top of the class (around line 825, after `private _llm`), add:

```typescript
  private streamManager: AlpacaStreamManager | null = null;
```

Add a new import at the top of the file alongside the existing alpaca import:

```typescript
import { AlpacaStreamManager } from "../providers/alpaca/stream";
import { parseBoolean } from "../lib/utils";
```

Add a private method to lazily initialize the stream manager. Place it near the other private helpers, before `jsonResponse()`:

```typescript
  private ensureStreamManager(): AlpacaStreamManager {
    if (!this.streamManager) {
      this.streamManager = new AlpacaStreamManager({
        apiKey: this.env.ALPACA_API_KEY,
        apiSecret: this.env.ALPACA_API_SECRET,
        paper: parseBoolean(this.env.ALPACA_PAPER, true),
      });

      this.streamManager.setUpdateHandler((symbol, priceState) => {
        this.broadcastPrice(symbol, priceState);
      });
    }

    if (!this.streamManager.isStarted()) {
      this.streamManager.start();

      // Subscribe to all currently held positions and active signal symbols
      const positionSymbols = Object.keys(this.state.positionEntries);
      const signalSymbols = [...new Set(this.state.signalCache.map((s) => s.symbol))];
      const allSymbols = [...new Set([...positionSymbols, ...signalSymbols])];
      if (allSymbols.length > 0) {
        this.streamManager.subscribe(allSymbols);
      }
    }

    return this.streamManager;
  }

  private broadcastPrice(symbol: string, priceState: PriceState): void {
    const msg = JSON.stringify({
      type: "price",
      symbol: priceState.symbol,
      price: priceState.price,
      bid: priceState.bid,
      ask: priceState.ask,
      volume: priceState.volume,
      change_pct: priceState.change_pct,
      updated_at: priceState.updated_at,
    });

    const barMsg = priceState.last_bar
      ? JSON.stringify({
          type: "bar",
          symbol,
          ...priceState.last_bar,
        })
      : null;

    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
        if (barMsg) ws.send(barMsg);
      } catch {
        // Client disconnected, hibernation will clean up
      }
    }
  }
```

Add the `PriceState` import at the top:

```typescript
import type { Account, LLMProvider, MarketClock, OrderParams, Position, PriceState } from "../providers/types";
```

**Step 2: Add the /stream WebSocket route to fetch()**

In the `fetch()` method, add a new case BEFORE the `default:` in the switch statement:

```typescript
        case "stream":
          return this.handleStreamUpgrade(request);
```

Add the handler method near the other trading endpoint handlers:

```typescript
  private handleStreamUpgrade(request: Request): Response {
    const url = new URL(request.url);
    const token = url.searchParams.get("token");

    if (!token || !this.constantTimeCompare(token, this.env.MAHORAGA_API_TOKEN)) {
      return new Response("Unauthorized", { status: 401 });
    }

    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    this.ctx.acceptWebSocket(server);

    // Start the stream manager if not already running
    const manager = this.ensureStreamManager();

    // Send initial snapshot of all cached prices
    const snapshot = JSON.stringify({
      type: "snapshot",
      prices: manager.getAllPrices(),
    });
    server.send(snapshot);

    return new Response(null, { status: 101, webSocket: client });
  }
```

Also add `"stream"` to the `protectedActions` array — actually no, the stream route handles its own auth via query param since WebSocket upgrades can't carry Authorization headers reliably. But we do need to skip the normal auth check for it. Add `"stream"` to the switch statement BEFORE the auth check by moving it, OR handle it in the default block. The simplest approach: add the case in the switch but also make sure it doesn't hit the protectedActions check. Since "stream" is NOT in the `protectedActions` array and doesn't match any prefix, it will pass through to the switch, which is correct.

**Step 3: Add WebSocket hibernation handlers**

Add these as public methods on the class (Cloudflare calls them automatically for hibernating WebSockets):

```typescript
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    try {
      const data = JSON.parse(message as string) as { type: string; symbols?: string[] };

      if (data.type === "subscribe" && data.symbols?.length) {
        const manager = this.ensureStreamManager();
        manager.subscribe(data.symbols);
      } else if (data.type === "unsubscribe" && data.symbols?.length) {
        if (this.streamManager) {
          this.streamManager.unsubscribe(data.symbols);
        }
      }
    } catch {
      // Ignore malformed messages
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): Promise<void> {
    ws.close(code, reason);

    // If no more dashboard clients and agent isn't mid-alarm, stop the stream to save resources
    const remaining = this.ctx.getWebSockets().length;
    if (remaining === 0 && this.streamManager) {
      console.log("[MahoragaHarness] No dashboard clients connected, stopping stream");
      this.streamManager.stop();
    }
  }
```

**Step 4: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 5: Run Biome**

Run: `npm run check`
Expected: No errors. Fix formatting if needed with `npm run check:fix`.

**Step 6: Run tests**

Run: `npm run test:run`
Expected: All 198 tests pass (no existing tests broken)

**Step 7: Commit**

```bash
git add src/durable-objects/mahoraga-harness.ts
git commit -m "feat: add WebSocket stream route with hibernation and price broadcasting"
```

---

## Task 4: Trading Agent Reads from Stream Cache

**Files:**
- Modify: `src/durable-objects/mahoraga-harness.ts`

**Step 1: Add a cache-read-with-REST-fallback helper**

Add this method near `ensureStreamManager()`:

```typescript
  private async getRealtimePrice(symbol: string): Promise<{ price: number; bid: number; ask: number } | null> {
    // Try stream cache first
    if (this.streamManager) {
      const cached = this.streamManager.getPrice(symbol);
      if (cached && cached.price > 0) {
        return { price: cached.price, bid: cached.bid, ask: cached.ask };
      }
    }

    // Fall back to REST
    try {
      const alpaca = createAlpacaProviders(this.env);
      const isCrypto = symbol.includes("/");
      const snapshot = isCrypto
        ? await alpaca.marketData.getCryptoSnapshot(symbol)
        : await alpaca.marketData.getSnapshot(symbol);
      return {
        price: snapshot.latest_trade.price,
        bid: snapshot.latest_quote.bid_price,
        ask: snapshot.latest_quote.ask_price,
      };
    } catch {
      return null;
    }
  }
```

**Step 2: Start stream manager in alarm()**

At the top of the `alarm()` method, after the `if (!this.state.enabled)` check, add:

```typescript
    // Ensure real-time stream is running during alarm cycles
    this.ensureStreamManager();
```

**Step 3: Update handleStatus() to attach cached prices**

In `handleStatus()`, after the existing data object in the `jsonResponse` call, add a `livePrices` field. Find the return statement and add:

```typescript
      livePrices: this.streamManager ? this.streamManager.getAllPrices() : {},
```

This goes inside the `data: { ... }` object alongside `enabled`, `account`, `positions`, etc.

**Step 4: Update handleQuote() to use cache**

Replace the `handleQuote` method to try the cache first:

```typescript
  private async handleQuote(symbol: string): Promise<Response> {
    // Try real-time cache first
    if (this.streamManager) {
      const cached = this.streamManager.getPrice(symbol);
      if (cached && cached.price > 0) {
        return this.jsonResponse({
          ok: true,
          data: cached,
        });
      }
    }

    // Fall back to REST snapshot
    try {
      const alpaca = createAlpacaProviders(this.env);
      const isCrypto = symbol.includes("/");
      const snapshot = isCrypto
        ? await alpaca.marketData.getCryptoSnapshot(symbol)
        : await alpaca.marketData.getSnapshot(symbol);

      const changePct = snapshot.prev_daily_bar
        ? ((snapshot.daily_bar.c - snapshot.prev_daily_bar.c) / snapshot.prev_daily_bar.c) * 100
        : 0;

      return this.jsonResponse({
        ok: true,
        data: {
          symbol,
          price: snapshot.latest_trade.price,
          bid: snapshot.latest_quote.bid_price,
          ask: snapshot.latest_quote.ask_price,
          change_pct: changePct,
          volume: snapshot.daily_bar.v,
          timestamp: snapshot.latest_trade.timestamp,
        },
      });
    } catch (error) {
      return this.jsonResponse({ ok: false, error: String(error) });
    }
  }
```

**Step 5: Verify and lint**

Run: `npx tsc --noEmit && npm run check`
Expected: No errors

**Step 6: Run tests**

Run: `npm run test:run`
Expected: All tests pass

**Step 7: Commit**

```bash
git add src/durable-objects/mahoraga-harness.ts
git commit -m "feat: trading agent reads from real-time stream cache with REST fallback"
```

---

## Task 5: Vite WebSocket Proxy

**Files:**
- Modify: `dashboard/vite.config.ts`

**Step 1: Add WebSocket proxy rule**

The existing `/api` proxy needs `ws: true` to forward WebSocket upgrades, and we need a dedicated `/ws` proxy rule for the stream endpoint:

```typescript
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const apiTarget = process.env.MAHORAGA_API_URL || `http://localhost:${process.env.WRANGLER_PORT || '8787'}`

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api/, '/agent'),
      },
      '/ws': {
        target: apiTarget,
        changeOrigin: true,
        secure: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/ws/, '/agent'),
      },
    },
  },
})
```

The dashboard will connect to `ws://localhost:3000/ws/stream?token=...` in dev, which Vite proxies to `ws://localhost:8787/agent/stream?token=...`.

**Step 2: Commit**

```bash
git add dashboard/vite.config.ts
git commit -m "feat: add WebSocket proxy rule for real-time stream"
```

---

## Task 6: useWebSocket React Hook

**Files:**
- Create: `dashboard/src/hooks/useWebSocket.ts`

**Step 1: Create the hook**

```typescript
import { useState, useEffect, useRef, useCallback } from 'react'
import type { PriceState } from '../types'

function getWsUrl(token: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = window.location.host
  return `${protocol}//${host}/ws/stream?token=${encodeURIComponent(token)}`
}

interface UseWebSocketReturn {
  prices: Record<string, PriceState>
  connected: boolean
  subscribe: (symbols: string[]) => void
  unsubscribe: (symbols: string[]) => void
}

export function useWebSocket(token: string): UseWebSocketReturn {
  const [prices, setPrices] = useState<Record<string, PriceState>>({})
  const [connected, setConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pricesRef = useRef<Record<string, PriceState>>({})
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirtyRef = useRef(false)

  // Throttled flush: batch price updates into React state at ~100ms intervals
  const schedulePriceFlush = useCallback(() => {
    if (flushTimerRef.current || !dirtyRef.current) return
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null
      if (dirtyRef.current) {
        dirtyRef.current = false
        setPrices({ ...pricesRef.current })
      }
    }, 100)
  }, [])

  const connect = useCallback(() => {
    if (!token) return

    try {
      const ws = new WebSocket(getWsUrl(token))

      ws.onopen = () => {
        setConnected(true)
        reconnectAttemptsRef.current = 0
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data)

          if (msg.type === 'snapshot' && msg.prices) {
            pricesRef.current = msg.prices
            dirtyRef.current = true
            // Flush snapshot immediately
            setPrices({ ...msg.prices })
          } else if (msg.type === 'price') {
            const existing = pricesRef.current[msg.symbol] || {} as PriceState
            pricesRef.current[msg.symbol] = {
              ...existing,
              symbol: msg.symbol,
              price: msg.price,
              bid: msg.bid,
              ask: msg.ask,
              volume: msg.volume ?? existing.volume ?? 0,
              change_pct: msg.change_pct ?? existing.change_pct ?? 0,
              last_bar: existing.last_bar ?? null,
              updated_at: msg.updated_at,
            }
            dirtyRef.current = true
            schedulePriceFlush()
          } else if (msg.type === 'bar') {
            const existing = pricesRef.current[msg.symbol]
            if (existing) {
              existing.last_bar = {
                o: msg.o,
                h: msg.h,
                l: msg.l,
                c: msg.c,
                v: msg.v,
                t: msg.t,
              }
              existing.volume = msg.v
              dirtyRef.current = true
              schedulePriceFlush()
            }
          }
        } catch {
          // Ignore malformed messages
        }
      }

      ws.onclose = () => {
        setConnected(false)
        wsRef.current = null
        // Reconnect with exponential backoff
        const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 30000)
        reconnectAttemptsRef.current++
        reconnectTimerRef.current = setTimeout(connect, delay)
      }

      ws.onerror = () => {
        // onclose will fire after this
      }

      wsRef.current = ws
    } catch {
      // Schedule reconnect
      const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 30000)
      reconnectAttemptsRef.current++
      reconnectTimerRef.current = setTimeout(connect, delay)
    }
  }, [token, schedulePriceFlush])

  useEffect(() => {
    connect()
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
      if (wsRef.current) wsRef.current.close()
    }
  }, [connect])

  const subscribe = useCallback((symbols: string[]) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe', symbols }))
    }
  }, [])

  const unsubscribe = useCallback((symbols: string[]) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'unsubscribe', symbols }))
    }
  }, [])

  return { prices, connected, subscribe, unsubscribe }
}
```

**Step 2: Verify it compiles**

Run: `cd dashboard && npx tsc --noEmit`
Expected: No errors

**Step 3: Commit**

```bash
git add dashboard/src/hooks/useWebSocket.ts
git commit -m "feat: add useWebSocket hook with throttled price updates"
```

---

## Task 7: Wire Dashboard Components to Live Prices

**Files:**
- Modify: `dashboard/src/App.tsx`
- Modify: `dashboard/src/components/TradeModal.tsx`

**Step 1: Instantiate useWebSocket in App.tsx**

Add import at the top:

```typescript
import { useWebSocket } from './hooks/useWebSocket'
```

Inside the `App` component, after the existing `useState` declarations, add:

```typescript
  const { prices: livePrices, connected: wsConnected, subscribe: wsSubscribe, unsubscribe: wsUnsubscribe } = useWebSocket(getApiToken())
```

**Step 2: Add connection indicator to the header**

In the header, next to the existing `StatusIndicator`, add a second one for the WebSocket:

```tsx
<StatusIndicator
  status={wsConnected ? 'active' : 'error'}
  label={wsConnected ? 'LIVE' : 'OFFLINE'}
  pulse={wsConnected}
/>
```

**Step 3: Pass livePrices to PositionRow**

Update the `PositionRow` component interface to accept an optional `livePrice` prop:

In the `PositionRowProps` interface (defined above `App`), add:

```typescript
  livePrice?: PriceState
```

In the `PositionRow` component body, use the live price when available:

```typescript
  const currentPrice = livePrice?.price || pos.current_price
  const liveUnrealizedPl = livePrice ? (currentPrice - pos.avg_entry_price) * pos.qty : pos.unrealized_pl
  const liveMarketValue = livePrice ? currentPrice * pos.qty : pos.market_value
  const plPct = (liveUnrealizedPl / (liveMarketValue - liveUnrealizedPl)) * 100
```

Then use `currentPrice`, `liveUnrealizedPl`, `liveMarketValue` in the render instead of `pos.current_price`, `pos.unrealized_pl`, `pos.market_value`.

In the `PositionRow` usage inside `App.tsx`, pass:

```tsx
livePrice={livePrices[pos.symbol]}
```

**Step 4: Update TradeModal to accept live prices**

Add a `livePrice` prop to `TradeModalProps`:

```typescript
interface TradeModalProps {
  onClose: () => void
  prefill?: TradePrefill
  livePrice?: PriceState
  onSubscribe?: (symbols: string[]) => void
}
```

Inside the TradeModal, when the symbol changes and a quote is needed:
- If `livePrice` exists and matches the symbol, use it directly instead of calling `fetchQuote()`
- Call `onSubscribe?.([symbol])` when a new symbol is entered to tell the DO to start streaming it
- Keep the existing REST `fetchQuote` as fallback when `livePrice` is not available

Where the TradeModal is rendered in App.tsx, pass:

```tsx
<TradeModal
  prefill={tradeModal}
  onClose={() => setTradeModal(null)}
  livePrice={tradeModal?.symbol ? livePrices[tradeModal.symbol] : undefined}
  onSubscribe={wsSubscribe}
/>
```

**Step 5: Update unrealized P&L totals in App.tsx**

The derived `unrealizedPl` calculation near the top of App uses `positions.reduce(...)`. Update it to use live prices when available:

```typescript
  const unrealizedPl = positions.reduce((sum, p) => {
    const live = livePrices[p.symbol]
    if (live?.price) {
      return sum + (live.price - p.avg_entry_price) * p.qty
    }
    return sum + p.unrealized_pl
  }, 0)
```

Note: `pos.avg_entry_price` is not in the dashboard's `Position` type. Check the type — if it's missing, use `(pos.market_value - pos.unrealized_pl) / pos.qty` as the entry price, or just keep the existing calculation and only override at the PositionRow level.

**Step 6: Verify it compiles**

Run: `cd dashboard && npx tsc --noEmit`
Expected: No errors

**Step 7: Commit**

```bash
git add dashboard/src/App.tsx dashboard/src/components/TradeModal.tsx
git commit -m "feat: wire dashboard components to live WebSocket prices"
```

---

## Task 8: Update Documentation

**Files:**
- Modify: `CLAUDE.md`

**Step 1: Add WebSocket endpoint to the manual trading endpoints table**

Add this row to the endpoints table:

```markdown
| `GET` | `/agent/stream?token=<TOKEN>` | WebSocket upgrade. Streams real-time prices for positions + signals. Supports `subscribe`/`unsubscribe` messages. |
```

**Step 2: Add streaming architecture note**

Under the "Manual Trading HTTP Endpoints" section, add:

```markdown
### Real-Time Price Streaming
The Durable Object maintains persistent WebSocket connections to Alpaca's streaming API (IEX for stocks, crypto endpoint for crypto). An in-memory `PriceState` cache is updated on every tick and serves both the autonomous trading agent and connected dashboard clients. Dashboard connects via `GET /agent/stream` WebSocket with token auth. Falls back to REST everywhere if the stream is unavailable.
```

**Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document WebSocket streaming endpoint and architecture"
```

---

## Task 9: Manual Testing Checklist

No code changes. Verify the full flow works end-to-end.

**Step 1: Start the backend**

Run: `npm run dev`

**Step 2: Start the dashboard**

Run: `cd dashboard && npm run dev`

**Step 3: Test WebSocket connection**

Open the dashboard. Check for the `LIVE` indicator in the header. Open browser devtools Network tab, filter by WS — you should see a WebSocket connection to `/ws/stream`.

**Step 4: Test trade modal live prices**

Click `[TRADE]`, type a symbol (e.g. `BTC/USD`). The price should update continuously without needing to blur the input.

**Step 5: Test position live P&L**

If you have open positions, the P&L column should update in real-time without waiting for the 5-second poll.

**Step 6: Test reconnection**

Stop and restart the backend (`npm run dev`). The dashboard should show `OFFLINE` briefly, then reconnect and show `LIVE` again.

**Step 7: Test fallback**

Stop the backend entirely. The trade modal should still work via REST fetch when you blur the symbol input — just not live.
