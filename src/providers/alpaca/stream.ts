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
    return [...this.stockConn.subscribedSymbols, ...this.cryptoConn.subscribedSymbols];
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
    const delay = Math.min(1000 * 2 ** conn.reconnectAttempts, 30000);
    conn.reconnectAttempts++;
    console.log(`[AlpacaStream] Reconnecting to ${conn.endpoint} in ${delay}ms (attempt ${conn.reconnectAttempts})`);
    conn.reconnectTimer = setTimeout(() => {
      conn.reconnectTimer = null;
      this.connectStream(conn);
    }, delay);
  }

  private sendAuth(ws: WebSocket): void {
    ws.send(
      JSON.stringify({
        action: "auth",
        key: this.config.apiKey,
        secret: this.config.apiSecret,
      })
    );
  }

  private sendSubscribe(conn: AlpacaStreamConnection, symbols: string[]): void {
    if (!conn.ws || conn.ws.readyState !== WebSocket.OPEN) return;
    conn.ws.send(
      JSON.stringify({
        action: "subscribe",
        trades: symbols,
        quotes: symbols,
        bars: symbols,
      })
    );
  }

  private sendUnsubscribe(conn: AlpacaStreamConnection, symbols: string[]): void {
    if (!conn.ws || conn.ws.readyState !== WebSocket.OPEN) return;
    conn.ws.send(
      JSON.stringify({
        action: "unsubscribe",
        trades: symbols,
        quotes: symbols,
        bars: symbols,
      })
    );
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
        const symbols = [...conn.subscribedSymbols];
        if (symbols.length > 0) this.sendSubscribe(conn, symbols);
        continue;
      }

      if (type === "error") {
        console.error("[AlpacaStream] Error:", msg);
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
        existing.price = msg.p as number;
        existing.updated_at = (msg.t as string) || new Date().toISOString();
      } else if (type === "q") {
        existing.bid = msg.bp as number;
        existing.ask = msg.ap as number;
      } else if (type === "b") {
        const bar: Bar = {
          t: msg.t as string,
          o: msg.o as number,
          h: msg.h as number,
          l: msg.l as number,
          c: msg.c as number,
          v: msg.v as number,
          n: (msg.n as number) || 0,
          vw: (msg.vw as number) || 0,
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
