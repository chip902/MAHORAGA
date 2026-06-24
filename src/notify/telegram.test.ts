import { describe, expect, it } from "vitest";
import type { OrderPreview } from "../mcp/types";
import { isAuthorizedChatId, parseCallbackData, renderApprovalMessage } from "./telegram";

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
