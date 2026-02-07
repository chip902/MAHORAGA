# Real-Time WebSocket Price Streaming

## Problem

The dashboard and trading agent rely entirely on REST polling for price data. The trade modal fetches a single snapshot on blur/enter. Positions update every 5 seconds via the status poll. The autonomous agent makes a fresh REST call for every price lookup during its alarm cycle. There is no real-time market data anywhere in the system.

## Solution

Add a persistent WebSocket connection from the Durable Object to Alpaca's streaming API. The Durable Object becomes the single real-time price authority for both the dashboard and the autonomous trading agent. The dashboard connects to the Durable Object via a second WebSocket to receive filtered updates.

## Architecture

```
Alpaca Stream API             Durable Object                Dashboard
(wss://stream.data)       (MahoragaHarness)             (React app)
       |                          |                          |
       |<--- WS #1 --->|   price cache (Map)   |<--- WS #2 --->|
       |   trades       |   + subscription      |   filtered    |
       |   quotes       |     management        |   updates     |
       |   bars         |                       |               |
```

**WS #1 (Alpaca -> Durable Object):** Single persistent connection per asset class. Subscribes to symbols for all open positions and active signals. Updates an in-memory price cache that both the trading agent and dashboard connections read from.

**WS #2 (Durable Object -> Dashboard):** The dashboard opens a WebSocket to the Durable Object. It receives a full snapshot on connect, then live updates as they arrive. Can subscribe to additional symbols on-the-fly (e.g. when the trade modal opens for a new symbol).

## Alpaca WebSocket Connection Manager

New file: `src/providers/alpaca/stream.ts`

### Two Connections

Alpaca uses separate WebSocket endpoints for stocks and crypto:

- `wss://stream.data.alpaca.markets/v2/iex` -- stocks (trades, quotes, minute bars)
- `wss://stream.data.alpaca.markets/v1beta3/crypto/us` -- crypto (trades, quotes, minute bars)

The `AlpacaStreamManager` class manages both connections.

### Authentication

Uses the existing `ALPACA_API_KEY` and `ALPACA_API_SECRET` environment variables. On connect, sends:

```json
{ "action": "auth", "key": "<API_KEY>", "secret": "<API_SECRET>" }
```

### Data Channels

Subscribes to three channels per symbol:

- **Trades** -- last trade price and size
- **Quotes** -- bid/ask with sizes
- **Minute bars** -- 1-minute OHLCV candles

Subscribe message:

```json
{ "action": "subscribe", "trades": ["AAPL"], "quotes": ["AAPL"], "bars": ["AAPL"] }
```

### Reconnection

If the connection drops, reconnects with exponential backoff: 1s, 2s, 4s, 8s, up to a 30-second max. Resubscribes to all active symbols on reconnect.

### Dynamic Subscriptions

When a position opens or a new signal arrives, the manager subscribes to that symbol on Alpaca. When a position closes and no dashboard client is watching it, it unsubscribes. Tracks a `Set<string>` of actively subscribed symbols.

### In-Memory Price Cache

Every incoming trade/quote/bar updates a `Map<string, PriceState>`:

```typescript
interface PriceState {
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

This cache is what the trading agent reads instead of making REST calls, and what gets forwarded to dashboard clients.

### Lifecycle

The manager starts when the Durable Object first needs real-time data (on `alarm()` or when a dashboard client connects). When no dashboard clients are connected AND the agent is not in an active alarm cycle, the connections can be torn down to save resources. They reconnect on next demand.

## Dashboard WebSocket (Durable Object -> Browser)

### Route

`GET /agent/stream` with `Upgrade: websocket` header. Auth token passed as a query parameter.

### Connection Flow

1. Dashboard opens `new WebSocket('/api/stream?token=<TOKEN>')`
2. The Durable Object's `fetch()` handler validates the token, calls `this.ctx.acceptWebSocket(ws)`
3. On connect, the Durable Object sends a snapshot of all current prices from the cache
4. After that, the Durable Object forwards live updates as they arrive from Alpaca

Uses Cloudflare's WebSocket hibernation API so idle connections don't burn CPU.

### Message Protocol (Durable Object -> Dashboard)

```json
{ "type": "snapshot", "prices": { "AAPL": { "price": 185.42, "bid": 185.40, "ask": 185.44, ... }, "BTC/USD": { ... } } }
{ "type": "price", "symbol": "AAPL", "price": 185.42, "bid": 185.40, "ask": 185.44, "volume": 48201300, "change_pct": 1.23, "updated_at": "..." }
{ "type": "bar", "symbol": "AAPL", "o": 185.0, "h": 185.5, "l": 184.9, "c": 185.42, "v": 12400, "t": "..." }
```

### Message Protocol (Dashboard -> Durable Object)

```json
{ "type": "subscribe", "symbols": ["TSLA"] }
{ "type": "unsubscribe", "symbols": ["TSLA"] }
```

### Multiple Clients

Multiple dashboard tabs can connect simultaneously. The Durable Object tracks connected clients via `this.ctx.getWebSockets()` and broadcasts to all of them.

## Dashboard React Integration

### useWebSocket Hook

New file: `dashboard/src/hooks/useWebSocket.ts`

- Opens the WebSocket on mount, reconnects on drop with exponential backoff
- Maintains a `Map<string, PriceState>` in a ref
- Triggers React state updates via a throttled callback (~100ms) to avoid re-rendering on every tick
- Exposes: `{ prices, subscribe, unsubscribe, connected }`

### Component Changes

| Component | Change |
|-----------|--------|
| **App.tsx** | Instantiates the hook at top level, passes `prices` down. Adds a `LIVE` / `OFFLINE` connection indicator. |
| **TradeModal** | Reads `prices[symbol]` instead of calling `fetchQuote()`. Price, bid/ask, and estimated cost update live. Falls back to REST fetch if WebSocket is disconnected. |
| **PositionRow** | Reads `prices[symbol]` for current price, recalculates P&L live instead of waiting for 5-second status poll. |
| **Active Signals** | Signals with a matching symbol in the stream update their price field live. |
| **Sparklines** | Minute bars from the stream append to position price histories, so sparklines animate forward in real-time instead of using mock data. |

Account-level data (equity, buying power, cash) still comes from the 5-second REST poll. Alpaca does not stream account data.

## Trading Agent Integration

### What Changes

- `MahoragaHarness` gets a `this.streamManager` property initialized lazily on first `alarm()` or first dashboard WebSocket connection.
- `handleStatus()` attaches latest prices from the stream cache to the response, so the dashboard gets live prices even on initial REST load before the WebSocket connects.
- `researchSignal()` and `runAnalyst()` read `this.streamManager.getPrice(symbol)` for instant price lookups instead of calling `alpaca.marketData.getSnapshot()`. Falls back to REST if the symbol isn't in the cache.

### What Does Not Change

- The `alarm()` loop timing and structure. The stream does not trigger trades -- the alarm cycle still drives decisions on its schedule.
- Policy engine, approval tokens, order execution.
- LLM prompts and research flow. They just get fresher price data as input.

### Graceful Degradation

The stream is an optimization layer with REST fallback everywhere. If the WebSocket drops, everything degrades to the existing REST behavior. No new failure modes for the autonomous agent.

## File Changes

| File | Change |
|------|--------|
| `src/providers/alpaca/stream.ts` | **New.** `AlpacaStreamManager` -- Alpaca WS connections, subscriptions, price cache, reconnection. |
| `src/providers/alpaca/index.ts` | Export the new stream module. |
| `src/providers/types.ts` | Add `PriceState` interface and stream types. |
| `src/durable-objects/mahoraga-harness.ts` | Add `this.streamManager`. Add `GET /agent/stream` WebSocket upgrade route. Wire hibernation handlers (`webSocketMessage`, `webSocketClose`). Update `handleStatus()` to attach cached prices. Add cache-read helper with REST fallback. |
| `dashboard/src/hooks/useWebSocket.ts` | **New.** Connection lifecycle, price store, subscribe/unsubscribe, throttled updates. |
| `dashboard/src/types.ts` | Add `PriceState` type. |
| `dashboard/src/App.tsx` | Instantiate hook, pass prices to children, add connection indicator. |
| `dashboard/src/components/TradeModal.tsx` | Read from live prices, keep REST as fallback. |

**Not touched:** Policy engine, approval flow, LLM prompts, cron jobs, MCP server, D1 queries.

## Estimated Size

~600-800 lines of new code, concentrated in `stream.ts` and `useWebSocket.ts`.
