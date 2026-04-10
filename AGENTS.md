# AGENTS.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Project Overview

MAHORAGA is an autonomous, LLM-powered trading agent that runs 24/7 on Cloudflare Workers. It monitors social sentiment (StockTwits, Reddit, Twitter), uses AI to analyze signals, and executes trades via Alpaca.

## Commands

### Development
```bash
npm run dev              # Start wrangler local dev server (port 8787)
npm run build            # Compile TypeScript
npm run typecheck        # Type check without emit
```

### Linting & Formatting (Biome)
```bash
npm run lint             # Lint src/
npm run lint:fix         # Auto-fix lint issues
npm run format           # Format src/
npm run check            # Run all Biome checks
npm run check:fix        # Auto-fix all Biome issues
```

### Testing (Vitest)
```bash
npm run test             # Watch mode
npm run test:run         # Single run
npx vitest run src/policy/engine.test.ts  # Run single test file
```

### Database (D1)
```bash
npm run db:migrate       # Apply migrations locally
npm run db:migrate:remote # Apply migrations to remote D1
```

### Deployment
```bash
npm run deploy           # Deploy to Cloudflare Workers
npm run deploy:production # Deploy to production environment
```

## Architecture

### Entry Points
- `src/index.ts` - HTTP handler, routes to MCP server or Harness Durable Object
- `src/jobs/cron.ts` - Cron trigger handlers

### Core Components

**MahoragaHarness** (`src/durable-objects/mahoraga-harness.ts`)
The autonomous trading engine. This is the main file to customize. Key sections:
- `AgentConfig` interface - All tunable parameters (position limits, risk thresholds, LLM models)
- `SOURCE_CONFIG` - Data source weights and sentiment scoring
- `alarm()` - Main loop: gather data → research signals → execute trades
- Data gatherers: `gatherStockTwits()`, `gatherReddit()`, `gatherCrypto()`, `gatherSECFilings()`
- LLM research: `researchSignal()`, `runPreMarketAnalysis()`, `analyzeSignalsWithLLM()`

Look for markers in the harness code:
- `[TUNE]` - Numeric values to adjust
- `[TOGGLE]` - Features to enable/disable
- `[CUSTOMIZABLE]` - Sections designed for modification

**MCP Server** (`src/mcp/agent.ts`)
Model Context Protocol interface providing tools for external AI agents. Categories: Auth, Account, Positions, Orders, Risk, Memory, Market Data, Technicals, Events, News, Research, Options.

**Policy Engine** (`src/policy/engine.ts`)
Trade validation and risk management. Evaluates orders against configurable limits before execution.

### Providers (`src/providers/`)
- `alpaca/` - Trading API client (orders, positions, market data, options)
- `llm/` - Multi-provider LLM abstraction (OpenAI, Anthropic, Google, xAI, DeepSeek, Cloudflare AI Gateway)
  - `factory.ts` - Provider creation based on `LLM_PROVIDER` env var
  - `ai-sdk.ts` - Vercel AI SDK integration
- `social/stocktwits.ts`, `news/sec-edgar.ts` - Data source clients

### Storage (`src/storage/`)
- `d1/` - SQL queries for trades, events, memory, risk state
- `kv/` - Cache client
- `r2/` - Artifact storage

### Dashboard (`dashboard/`)
Separate Vite/React app. Run with `cd dashboard && npm run dev`.

## Environment Variables

Required secrets (set via `npx wrangler secret put`):
- `ALPACA_API_KEY`, `ALPACA_API_SECRET` - Trading credentials
- `MAHORAGA_API_TOKEN` - API authentication
- `KILL_SWITCH_SECRET` - Emergency halt + token signing

LLM config:
- `LLM_PROVIDER` - `"openai-raw"` | `"ai-sdk"` | `"cloudflare-gateway"`
- `LLM_MODEL` - e.g., `"gpt-4o-mini"` or `"anthropic/claude-sonnet-4"`
- Provider keys: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `XAI_API_KEY`, `DEEPSEEK_API_KEY`

Optional: `TWITTER_BEARER_TOKEN`, `DISCORD_WEBHOOK_URL`, `ALPACA_PAPER`

## API Endpoints

All `/agent/*` endpoints require `Authorization: Bearer <MAHORAGA_API_TOKEN>`:
- `/agent/status` - Full agent state
- `/agent/enable` / `/agent/disable` - Control agent
- `/agent/config` (GET/POST) - Read/update config
- `/agent/trigger` - Manual alarm trigger for testing
- `/agent/kill` - Emergency halt (requires `KILL_SWITCH_SECRET`)

## Key Patterns

### Adding a New Data Source
1. Create `gather*()` method returning `Signal[]`
2. Add to `runDataGatherers()` Promise.all
3. Add source weight to `SOURCE_CONFIG.weights`

### Order Flow (MCP)
1. `orders-preview` → validates, returns `approval_token`
2. `orders-submit` with token → executes order

### Two LLM Models
- `llm_model` (cheap, e.g., gpt-4o-mini) - Bulk research
- `llm_analyst_model` (smart, e.g., gpt-4o) - Final trading decisions
