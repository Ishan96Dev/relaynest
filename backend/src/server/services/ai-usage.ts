import "server-only";
import type { ModelSource } from "@backend/server/ai/model-catalog";
import { isPaidModelSource, usdToInr } from "@backend/server/ai/pricing";
import { requireAuth, type AuthContext } from "@backend/server/auth/context";
import { getEntitlements } from "@backend/server/billing/entitlements";
import {
  getUsdToInrRate,
  getWorkspaceAiBudget,
  type WorkspaceAiBudgetDto,
} from "@backend/server/services/ai-budget";

export interface AiUsageData {
  days: number;
  maxDays: number;
  usdToInr: number;
  budget: WorkspaceAiBudgetDto;
  totals: {
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number;
    costInr: number;
    paidRequests: number;
    paidTokens: number;
    paidCostUsd: number;
    paidCostInr: number;
    freeTokens: number;
  };
  byProvider: {
    source: ModelSource;
    requests: number;
    tokens: number;
    costUsd: number;
    costInr: number;
    isPaid: boolean;
  }[];
  byModel: {
    slug: string;
    source: ModelSource;
    requests: number;
    promptTokens: number;
    completionTokens: number;
    tokens: number;
    costUsd: number;
    costInr: number;
    isPaid: boolean;
  }[];
  byOrigin: { origin: string; requests: number; tokens: number; costUsd: number; costInr: number }[];
  daily: { day: string; tokens: number; costUsd: number; costInr: number }[];
  /** Vercel AI Gateway account balance. Only present for platform admins, because it describes the shared provider account. */
  gateway: { balance: number; totalUsed: number } | null;
}

interface Row {
  source: string;
  model_slug: string;
  origin: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number | string;
  created_at: string;
}

const isPlatformAdmin = (email?: string) =>
  Boolean(
    email &&
      (process.env.PLATFORM_ADMIN_EMAILS ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
        .includes(email.toLowerCase()),
  );

/** Account-level balance and lifetime spend from Vercel's GET /v1/credits. NVIDIA Build has no equivalent endpoint. */
async function gatewayCredits(): Promise<AiUsageData["gateway"]> {
  const key = process.env.AI_GATEWAY_API_KEY?.trim();
  if (!key) return null;
  try {
    const res = await fetch("https://ai-gateway.vercel.sh/v1/credits", {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { balance?: string; total_used?: string };
    return { balance: Number(j.balance ?? 0), totalUsed: Number(j.total_used ?? 0) };
  } catch {
    return null;
  }
}

function normalizeSource(raw: string): ModelSource {
  if (raw === "google" || raw === "openai" || raw === "vercel" || raw === "nvidia") return raw;
  return "nvidia";
}

export async function getAiUsage(ctx?: AuthContext, requestedDays = 7): Promise<AiUsageData> {
  const c = ctx ?? (await requireAuth());
  const { plan } = await getEntitlements(c.workspaceId);
  const maxDays = Math.min(30, plan.limits.analyticsDays);
  const days = Math.max(1, Math.min(requestedDays, maxDays));
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);

  const fxRate = await getUsdToInrRate();
  const [{ data }, gateway, budget] = await Promise.all([
    c.supabase
      .from("ai_usage_events")
      .select("source, model_slug, origin, prompt_tokens, completion_tokens, total_tokens, cost_usd, created_at")
      .eq("workspace_id", c.workspaceId)
      .gte("created_at", since.toISOString())
      .order("created_at", { ascending: false })
      .limit(10000),
    isPlatformAdmin(c.email) ? gatewayCredits() : Promise.resolve(null),
    getWorkspaceAiBudget(c.workspaceId, fxRate),
  ]);

  const rows = (data ?? []) as Row[];
  const totals = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    costInr: 0,
    paidRequests: 0,
    paidTokens: 0,
    paidCostUsd: 0,
    paidCostInr: 0,
    freeTokens: 0,
  };
  const providers = new Map<
    ModelSource,
    { source: ModelSource; requests: number; tokens: number; costUsd: number; costInr: number; isPaid: boolean }
  >();
  const models = new Map<
    string,
    {
      slug: string;
      source: ModelSource;
      requests: number;
      promptTokens: number;
      completionTokens: number;
      tokens: number;
      costUsd: number;
      costInr: number;
      isPaid: boolean;
    }
  >();
  const origins = new Map<string, { origin: string; requests: number; tokens: number; costUsd: number; costInr: number }>();
  const daily = new Map<string, { day: string; tokens: number; costUsd: number; costInr: number }>();

  for (let i = 0; i < days; i++) {
    const d = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    daily.set(d, { day: d, tokens: 0, costUsd: 0, costInr: 0 });
  }

  for (const r of rows) {
    const cost = Number(r.cost_usd) || 0;
    const source = normalizeSource(r.source);
    const isPaid = isPaidModelSource(source) || cost > 0;
    const promptTokens = Number(r.prompt_tokens) || 0;
    const completionTokens = Number(r.completion_tokens) || 0;
    const totalTokens = Number(r.total_tokens) || 0;

    totals.requests++;
    totals.promptTokens += promptTokens;
    totals.completionTokens += completionTokens;
    totals.totalTokens += totalTokens;
    totals.costUsd += cost;
    if (isPaid) {
      totals.paidRequests++;
      totals.paidTokens += totalTokens;
      totals.paidCostUsd += cost;
    } else {
      totals.freeTokens += totalTokens;
    }

    const p = providers.get(source) ?? {
      source,
      requests: 0,
      tokens: 0,
      costUsd: 0,
      costInr: 0,
      isPaid: isPaidModelSource(source),
    };
    p.requests++;
    p.tokens += totalTokens;
    p.costUsd += cost;
    providers.set(source, p);

    const mKey = `${source}:${r.model_slug}`;
    const m = models.get(mKey) ?? {
      slug: r.model_slug,
      source,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      tokens: 0,
      costUsd: 0,
      costInr: 0,
      isPaid,
    };
    m.requests++;
    m.promptTokens += promptTokens;
    m.completionTokens += completionTokens;
    m.tokens += totalTokens;
    m.costUsd += cost;
    models.set(mKey, m);

    const o = origins.get(r.origin) ?? { origin: r.origin, requests: 0, tokens: 0, costUsd: 0, costInr: 0 };
    o.requests++;
    o.tokens += totalTokens;
    o.costUsd += cost;
    origins.set(r.origin, o);

    const day = daily.get(r.created_at.slice(0, 10));
    if (day) {
      day.tokens += totalTokens;
      day.costUsd += cost;
    }
  }

  totals.costInr = usdToInr(totals.costUsd, fxRate);
  totals.paidCostInr = usdToInr(totals.paidCostUsd, fxRate);

  const byProvider = [...providers.values()]
    .map((p) => ({ ...p, costInr: usdToInr(p.costUsd, fxRate) }))
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);

  const byModel = [...models.values()]
    .map((m) => ({ ...m, costInr: usdToInr(m.costUsd, fxRate) }))
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens)
    .slice(0, 15);

  const byOrigin = [...origins.values()]
    .map((o) => ({ ...o, costInr: usdToInr(o.costUsd, fxRate) }))
    .sort((a, b) => b.tokens - a.tokens);

  const dailyList = [...daily.values()].map((d) => ({ ...d, costInr: usdToInr(d.costUsd, fxRate) }));

  return {
    days,
    maxDays,
    usdToInr: fxRate,
    budget,
    totals,
    gateway,
    byProvider,
    byModel,
    byOrigin,
    daily: dailyList,
  };
}
