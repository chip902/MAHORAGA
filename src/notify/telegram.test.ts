import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../env.d";
import type { OrderPreview } from "../mcp/types";
import {
  answerCallbackQuery,
  isAuthorizedChatId,
  parseCallbackData,
  renderApprovalMessage,
  sendApprovalMessage,
  sendText,
} from "./telegram";

const preview: OrderPreview = {
  symbol: "AAPL",
  asset_class: "us_equity",
  side: "buy",
  qty: 3,
  order_type: "market",
  time_in_force: "day",
  estimated_price: 150,
  estimated_cost: 450,
};

describe("parseCallbackData", () => {
  it("splits id and action on the last colon", () => {
    expect(parseCallbackData("abc-123:approve")).toEqual({ approvalId: "abc-123", action: "approve" });
    expect(parseCallbackData("id:with:colons:reject")).toEqual({ approvalId: "id:with:colons", action: "reject" });
  });
  it("rejects malformed or unknown actions", () => {
    expect(parseCallbackData(undefined)).toBeNull();
    expect(parseCallbackData("noaction")).toBeNull();
    expect(parseCallbackData(":approve")).toBeNull();
    expect(parseCallbackData("abc:maybe")).toBeNull();
  });
});

describe("isAuthorizedChatId", () => {
  it("matches by string-normalized equality", () => {
    expect(isAuthorizedChatId(12345, "12345")).toBe(true);
    expect(isAuthorizedChatId("12345", "12345")).toBe(true);
  });
  it("fails closed on mismatch or missing config", () => {
    expect(isAuthorizedChatId(999, "12345")).toBe(false);
    expect(isAuthorizedChatId(12345, undefined)).toBe(false);
    expect(isAuthorizedChatId(undefined, "12345")).toBe(false);
    expect(isAuthorizedChatId(12345, "")).toBe(false);
  });
});

describe("renderApprovalMessage", () => {
  it("includes side/size/symbol and an approve/reject keyboard wired to the id", () => {
    const { text, reply_markup } = renderApprovalMessage({
      approvalId: "abc-123",
      preview,
      rationale: { summary: "momentum breakout", sharpe: 1.8 },
      expiresAt: "2026-06-23T18:00:00Z",
    });
    expect(text).toContain("BUY");
    expect(text).toContain("AAPL");
    expect(text).toContain("momentum breakout");
    expect(JSON.stringify(reply_markup)).toContain("abc-123:approve");
    expect(JSON.stringify(reply_markup)).toContain("abc-123:reject");
  });
});

function tgEnv(): Env {
  return { TELEGRAM_BOT_TOKEN: "BOT", TELEGRAM_CHAT_ID: "555" } as Env;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("telegram senders", () => {
  it("sendText posts to the bot sendMessage endpoint with the chat id", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );
    const res = await sendText(tgEnv(), "hello");
    expect(res.ok).toBe(true);
    expect(calls[0]!.url).toContain("/botBOT/sendMessage");
    expect(calls[0]!.body).toMatchObject({ chat_id: "555", text: "hello" });
  });

  it("sendApprovalMessage sends the rendered keyboard", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await sendApprovalMessage(tgEnv(), {
      approvalId: "abc-123",
      preview: preview, // from the earlier describe block
      expiresAt: "2026-06-23T18:00:00Z",
    });
    expect(res.ok).toBe(true);
    const firstCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(firstCall[1].body));
    expect(JSON.stringify(body.reply_markup)).toContain("abc-123:approve");
  });

  it("returns ok:false when the bot token is missing", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const res = await sendText({} as Env, "x");
    expect(res.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answerCallbackQuery swallows network errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      })
    );
    await expect(answerCallbackQuery(tgEnv(), "cq1", "ok")).resolves.toBeUndefined();
  });
});
