import { decideApproval } from "./approvals/decision";
import { getHarnessStub } from "./durable-objects/mahoraga-harness";
import type { Env } from "./env.d";
import { handleCronEvent } from "./jobs/cron";
import { MahoragaMcpAgent } from "./mcp/agent";
import {
  answerCallbackQuery,
  isAuthorizedChatId,
  parseCallbackData,
  sendText,
  type TelegramUpdate,
} from "./notify/telegram";
import { getDefaultPolicyConfig } from "./policy/config";
import { getHumanGateConfig } from "./policy/human-gate-config";
import { createAlpacaProviders } from "./providers/alpaca";
import { createD1Client } from "./storage/d1/client";
import { getPolicyConfig } from "./storage/d1/queries/policy-config";
import {
  dismissRecommendation,
  listActiveRecommendations,
  listProfiles,
  markRecommendationExecuted,
} from "./storage/d1/queries/profiles";

export { SessionDO } from "./durable-objects/session";
export { MahoragaMcpAgent };
export { MahoragaHarness } from "./durable-objects/mahoraga-harness";

function constantTimeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function isAuthorized(request: Request, env: Env): boolean {
  const token = env.MAHORAGA_API_TOKEN;
  if (!token) return false;
  const authHeader = request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return false;
  return constantTimeCompare(authHeader.slice(7), token);
}

function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: "Unauthorized. Requires: Authorization: Bearer <MAHORAGA_API_TOKEN>" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response(
        JSON.stringify({
          status: "ok",
          timestamp: new Date().toISOString(),
          environment: env.ENVIRONMENT,
        }),
        {
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    if (url.pathname === "/") {
      return new Response(
        JSON.stringify({
          name: "mahoraga",
          version: "0.3.0",
          description: "Autonomous LLM-powered trading agent on Cloudflare Workers",
          endpoints: {
            health: "/health",
            mcp: "/mcp (auth required)",
            api: "/api/* (auth required, dashboard)",
            agent: "/agent/* (auth required)",
          },
        }),
        {
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    if (url.pathname.startsWith("/mcp")) {
      if (!isAuthorized(request, env)) {
        return unauthorizedResponse();
      }
      return MahoragaMcpAgent.mount("/mcp", { binding: "MCP_AGENT" }).fetch(request, env, ctx);
    }

    if (url.pathname.startsWith("/api")) {
      if (!isAuthorized(request, env)) {
        return unauthorizedResponse();
      }

      const apiPath = url.pathname.slice(4); // strip "/api"

      // ── Profile & Advisory routes (D1-backed, no DO needed) ──
      if (apiPath === "/profiles" && request.method === "GET") {
        return handleListProfiles(env);
      }
      if (apiPath === "/advisory" && request.method === "GET") {
        const profileId = url.searchParams.get("profile_id") ?? undefined;
        return handleListAdvisory(env, profileId);
      }
      if (apiPath === "/advisory/executed" && request.method === "POST") {
        return handleMarkExecuted(request, env);
      }
      if (apiPath === "/advisory/dismiss" && request.method === "POST") {
        return handleDismissRecommendation(request, env);
      }

      // ── Proxy remaining /api/* to the Durable Object as /agent/* ──
      const stub = getHarnessStub(env);
      const agentPath = apiPath || "/status";
      const agentUrl = new URL(agentPath, "http://harness");
      agentUrl.search = url.search;
      return stub.fetch(
        new Request(agentUrl.toString(), {
          method: request.method,
          headers: request.headers,
          body: request.body,
        })
      );
    }

    if (url.pathname.startsWith("/agent")) {
      const agentPath = url.pathname.replace("/agent", "");

      // Profile & advisory routes (D1-backed, intercept before DO)
      // These require header auth since they don't go through the DO
      if (agentPath === "/profiles" && request.method === "GET") {
        if (!isAuthorized(request, env)) return unauthorizedResponse();
        return handleListProfiles(env);
      }
      if (agentPath === "/advisory" && request.method === "GET") {
        if (!isAuthorized(request, env)) return unauthorizedResponse();
        const profileId = url.searchParams.get("profile_id") ?? undefined;
        return handleListAdvisory(env, profileId);
      }
      if (agentPath === "/advisory/executed" && request.method === "POST") {
        if (!isAuthorized(request, env)) return unauthorizedResponse();
        return handleMarkExecuted(request, env);
      }
      if (agentPath === "/advisory/dismiss" && request.method === "POST") {
        if (!isAuthorized(request, env)) return unauthorizedResponse();
        return handleDismissRecommendation(request, env);
      }

      // All other /agent routes pass through to the DO (which handles its own auth, including query param tokens for WebSocket)
      const stub = getHarnessStub(env);
      const agentUrl = new URL(agentPath || "/status", "http://harness");
      agentUrl.search = url.search;
      return stub.fetch(
        new Request(agentUrl.toString(), {
          method: request.method,
          headers: request.headers,
          body: request.body,
        })
      );
    }

    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      return handleTelegramWebhook(request, env);
    }

    if (url.pathname.startsWith("/v1/approvals/") && url.pathname.endsWith("/decision") && request.method === "POST") {
      return handleAdminDecision(request, env, url);
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const cronId = event.cron;
    console.log(`Cron triggered: ${cronId} at ${new Date().toISOString()}`);
    ctx.waitUntil(handleCronEvent(cronId, env));
  },
};

// ── API Route Handlers ──

function jsonOk(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    headers: { "Content-Type": "application/json" },
  });
}

function jsonError(message: string, status = 400): Response {
  return new Response(JSON.stringify({ success: false, error: message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function handleListProfiles(env: Env): Promise<Response> {
  const db = createD1Client(env.DB);
  const profiles = await listProfiles(db);
  return jsonOk({ profiles });
}

async function handleListAdvisory(env: Env, profileId?: string): Promise<Response> {
  const db = createD1Client(env.DB);
  const recommendations = await listActiveRecommendations(db, profileId);
  return jsonOk({ recommendations });
}

async function handleMarkExecuted(request: Request, env: Env): Promise<Response> {
  const body = await request.json<{ recommendation_id?: string; executed_price?: number }>();
  if (!body.recommendation_id || body.executed_price === undefined) {
    return jsonError("Missing recommendation_id or executed_price");
  }
  const db = createD1Client(env.DB);
  await markRecommendationExecuted(db, body.recommendation_id, body.executed_price);
  return jsonOk({ updated: true });
}

async function handleDismissRecommendation(request: Request, env: Env): Promise<Response> {
  const body = await request.json<{ recommendation_id?: string }>();
  if (!body.recommendation_id) {
    return jsonError("Missing recommendation_id");
  }
  const db = createD1Client(env.DB);
  await dismissRecommendation(db, body.recommendation_id);
  return jsonOk({ dismissed: true });
}

async function resolvePolicyAndGate(env: Env) {
  const db = createD1Client(env.DB);
  const alpaca = createAlpacaProviders(env);
  const policyConfig = (await getPolicyConfig(db)) ?? getDefaultPolicyConfig(env);
  const gateConfig = getHumanGateConfig(env);
  return { db, alpaca, policyConfig, gateConfig };
}

async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  // Telegram setWebhook secret_token arrives in this header.
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!env.TELEGRAM_WEBHOOK_SECRET || !secret || !constantTimeCompare(secret, env.TELEGRAM_WEBHOOK_SECRET)) {
    return new Response("forbidden", { status: 403 });
  }

  const update = (await request.json<TelegramUpdate>().catch(() => null)) as TelegramUpdate | null;
  const cq = update?.callback_query;
  if (!cq) return new Response("ok"); // ignore non-button updates

  if (!isAuthorizedChatId(cq.from?.id, env.TELEGRAM_CHAT_ID)) {
    await answerCallbackQuery(env, cq.id, "Not authorized");
    return new Response("ok");
  }

  const parsed = parseCallbackData(cq.data);
  if (!parsed) {
    await answerCallbackQuery(env, cq.id);
    return new Response("ok");
  }

  const { db, alpaca, policyConfig, gateConfig } = await resolvePolicyAndGate(env);
  const result = await decideApproval({
    env,
    db,
    alpaca,
    gateConfig,
    policyConfig,
    approvalId: parsed.approvalId,
    action: parsed.action,
    decidedBy: `tg:${cq.from?.id}`,
    nowMs: Date.now(),
  });

  await answerCallbackQuery(env, cq.id, result.status);
  await sendText(env, `Trade ${parsed.approvalId.slice(0, 8)}: ${result.status} - ${result.detail}`);
  return new Response("ok");
}

async function handleAdminDecision(request: Request, env: Env, url: URL): Promise<Response> {
  // Fallback when Telegram is down. Authed by KILL_SWITCH_SECRET.
  const secret = request.headers.get("X-Admin-Secret");
  if (!env.KILL_SWITCH_SECRET || !secret || !constantTimeCompare(secret, env.KILL_SWITCH_SECRET)) {
    return unauthorizedResponse();
  }
  const match = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/decision$/);
  const approvalId = match?.[1];
  const body = await request.json<{ action?: "approve" | "reject" }>().catch(() => null);
  if (!approvalId || (body?.action !== "approve" && body?.action !== "reject")) {
    return jsonError("approvalId (path) and action ('approve'|'reject') required");
  }

  const { db, alpaca, policyConfig, gateConfig } = await resolvePolicyAndGate(env);
  const result = await decideApproval({
    env,
    db,
    alpaca,
    gateConfig,
    policyConfig,
    approvalId,
    action: body.action,
    decidedBy: "admin",
    nowMs: Date.now(),
  });
  return jsonOk(result);
}
