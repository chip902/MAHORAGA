# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MAHORAGA is an autonomous, LLM-powered trading agent running 24/7 on Cloudflare Workers. It monitors social sentiment (StockTwits, Reddit, Twitter), uses AI to analyze signals, and executes trades via Alpaca. Built with TypeScript, deployed as Cloudflare Durable Objects with D1 (SQL), KV (cache), and R2 (storage).

## Commands

```bash
# Development
npm run dev                    # Wrangler local dev server (port 8787)
npm run build                  # Compile TypeScript
npm run typecheck              # Type check without emit

# Linting & Formatting (Biome)
npm run check                  # Run all Biome checks
npm run check:fix              # Auto-fix all Biome issues
npm run lint                   # Lint src/
npm run format                 # Format src/

# Testing (Vitest)
npm run test                   # Watch mode
npm run test:run               # Single run
npx vitest run src/policy/engine.test.ts  # Run single test file

# Database
npm run db:migrate             # Apply D1 migrations locally
npm run db:migrate:remote      # Apply to remote D1

# Deployment
npm run deploy                 # Deploy to Cloudflare Workers

# Dashboard (separate app)
cd dashboard && npm run dev    # Vite dev server
```

## Code Style

Biome enforces: double quotes, semicolons, 2-space indentation, 120-char line width, ES5 trailing commas. Notable disabled rules: `noExplicitAny`, `noNonNullAssertion`, `noAssignInExpressions`, `useTemplate`, `useOptionalChain`.

## Architecture

### Entry Points
- `src/index.ts` — HTTP handler, routes to MCP server or Harness Durable Object
- `src/jobs/cron.ts` — Cron trigger handlers (5 schedules for trading hours, market open/close, daily reset, hourly cache)

### Core Components

**MahoragaHarness** (`src/durable-objects/mahoraga-harness.ts`) — The autonomous trading engine and main customization target (~3,400 lines). Its `alarm()` method is the main loop: gather data → research signals → execute trades. Look for inline markers:
- `[TUNE]` — Numeric values to adjust
- `[TOGGLE]` — Features to enable/disable
- `[CUSTOMIZABLE]` — Sections designed for modification

**MCP Server** (`src/mcp/agent.ts`) — Model Context Protocol interface exposing tools in categories: Auth, Account, Positions, Orders, Risk, Memory, Market Data, Technicals, Events, News, Research, Options.

**Policy Engine** (`src/policy/engine.ts`) — Risk management layer that validates every order against configurable limits (kill switch, daily loss, position size, buying power, etc.). Returns approval tokens with 5-minute TTL.

### Providers (`src/providers/`)
- `alpaca/` — Trading API client (orders, positions, market data, options)
- `llm/factory.ts` — Multi-provider LLM abstraction with three modes: `openai-raw`, `ai-sdk` (OpenAI/Anthropic/Google/xAI/DeepSeek), `cloudflare-gateway`
- `social/stocktwits.ts`, `news/sec-edgar.ts` — Data source clients

### Storage (`src/storage/`)
- `d1/` — SQL queries (trades, events, memory, risk state, policy config)
- `kv/` — Signal/data cache
- `r2/` — Artifact storage

### Order Flow (MCP two-phase commit)
1. `orders-preview` validates order → returns HMAC-signed `approval_token`
2. `orders-submit` with token → executes via Alpaca

### Manual Trading HTTP Endpoints (Dashboard)
All require `Authorization: Bearer <MAHORAGA_API_TOKEN>`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/agent/quote/{symbol}` | Real-time quote (stocks & crypto). Crypto symbols contain `/`. |
| `POST` | `/agent/order/preview` | Preview order + run policy engine. Returns `approval_token` if allowed. Body: `{ symbol, side, qty?, notional?, order_type?, limit_price?, stop_price?, time_in_force? }` |
| `POST` | `/agent/order/submit` | Execute a previewed order. Body: `{ approval_token }`. Token has 5-min TTL. |
| `POST` | `/agent/position/close` | Close a position (full or partial). Body: `{ symbol, qty?, percentage? }` |
| `GET` | `/agent/orders` | List open orders (limit 50). |
| `POST` | `/agent/order/cancel` | Cancel an open order. Body: `{ order_id }` |
| `GET` | `/agent/stream?token=<TOKEN>` | WebSocket upgrade. Streams real-time prices for positions + signals. Supports `subscribe`/`unsubscribe` messages. |

### Real-Time Price Streaming
The Durable Object maintains persistent WebSocket connections to Alpaca's streaming API (IEX for stocks, crypto endpoint for crypto). An in-memory `PriceState` cache is updated on every tick and serves both the autonomous trading agent and connected dashboard clients. Dashboard connects via `GET /agent/stream` WebSocket with token auth. Falls back to REST everywhere if the stream is unavailable.

Key files:
- `src/providers/alpaca/stream.ts` — `AlpacaStreamManager` with dual WS connections, reconnection, subscription management
- `dashboard/src/hooks/useWebSocket.ts` — React hook with throttled state updates and reconnection

### Two-Tier LLM Strategy
- `llm_model` (cheap, e.g. gpt-4o-mini) — Bulk signal research
- `llm_analyst_model` (smart, e.g. gpt-4o) — Final trading decisions

### Adding a New Data Source
1. Create `gather*()` method returning `Signal[]`
2. Add to `runDataGatherers()` Promise.all
3. Add source weight to `SOURCE_CONFIG.weights`

## Testing

Vitest with globals enabled, node environment. Test files live alongside source as `*.test.ts`. Coverage tracks `src/policy/**` and `src/schemas/**` via V8 provider.

## CI

GitHub Actions (`.github/workflows/ci.yml`): typecheck → test → lint on all pushes/PRs. Auto-deploy to Cloudflare on main branch merges.

## Environment

Secrets set via `npx wrangler secret put`. Required: `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `MAHORAGA_API_TOKEN`, `KILL_SWITCH_SECRET`. LLM config: `LLM_PROVIDER`, `LLM_MODEL`, plus provider-specific API keys. Optional: `TWITTER_BEARER_TOKEN`, `DISCORD_WEBHOOK_URL`, `ALPACA_PAPER`.

## Dashboard

Separate Vite/React 19 app in `dashboard/` with TailwindCSS 4. Has its own `package.json` and must be run independently.
