import "server-only";
import { z } from "zod";
import { isSupabaseConfigured } from "@backend/lib/env/public";
import { ApiError } from "@backend/lib/http/api";
import { createAdminClient } from "@backend/lib/supabase/admin";
import { requireWrite, type AuthContext } from "@backend/server/auth/context";
import { MODEL_CATALOG, type ProviderRecord } from "@backend/server/ai/model-catalog";
import { DEFAULT_USD_TO_INR, formatInr, formatUsd, inrToUsd, usdToInr } from "@backend/server/ai/pricing";
import { currentUsageScope } from "@backend/server/ai/usage";
import { notifyOwners } from "@backend/server/notifications";

export type BudgetCurrency = "USD" | "INR";

export interface WorkspaceAiBudgetDto {
  monthlyLimitUsd: number | null;
  monthlyLimitInr: number | null;
  preferredCurrency: BudgetCurrency;
  alertThresholdPct: number;
  hardStop: boolean;
  monthPaidSpendUsd: number;
  monthPaidSpendInr: number;
  monthPaidTokens: number;
  monthPaidRequests: number;
  percentUsed: number | null;
  limitReached: boolean;
  usdToInr: number;
  updatedAt: string | null;
}

export const updateAiBudgetInput = z.object({
  /** Pass `null` to remove the monthly cap (unlimited). */
  monthlyLimit: z.number().min(0).max(1_000_000).nullable(),
  currency: z.enum(["USD", "INR"]).default("INR"),
  alertThresholdPct: z.number().int().min(10).max(100).default(80),
  hardStop: z.boolean().default(true),
});

export type UpdateAiBudgetInput = z.infer<typeof updateAiBudgetInput>;

// ---------- USD -> INR rate with 6h cache ----------
const FX_TTL_MS = 6 * 3_600_000;
let fxCache: { at: number; rate: number } | null = null;

/** Resolves USD -> INR rate: `USD_TO_INR_RATE` env override -> live Yahoo Finance `INR=X` (6h cached) -> default 86.50. */
export async function getUsdToInrRate(): Promise<number> {
  const envRate = Number(process.env.USD_TO_INR_RATE);
  if (Number.isFinite(envRate) && envRate > 10 && envRate < 500) return envRate;
  if (fxCache && Date.now() - fxCache.at < FX_TTL_MS) return fxCache.rate;
  try {
    const res = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/INR%3DX?range=1d&interval=1d", {
      headers: { "user-agent": "RelayNest/1.0" },
      signal: AbortSignal.timeout(3_500),
    });
    if (res.ok) {
      const json = (await res.json()) as { chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> } };
      const price = json.chart?.result?.[0]?.meta?.regularMarketPrice;
      if (typeof price === "number" && Number.isFinite(price) && price > 50 && price < 200) {
        fxCache = { at: Date.now(), rate: Number(price.toFixed(2)) };
        return fxCache.rate;
      }
    }
  } catch {
    // Offline / rate-limited: fall back smoothly to DEFAULT_USD_TO_INR.
  }
  fxCache = { at: Date.now(), rate: DEFAULT_USD_TO_INR };
  return DEFAULT_USD_TO_INR;
}

// ---------- Per-workspace monthly paid spend & budget cache (30s) ----------
interface BudgetState {
  at: number;
  monthlyLimitUsd: number | null;
  preferredCurrency: BudgetCurrency;
  alertThresholdPct: number;
  hardStop: boolean;
  updatedAt: string | null;
  monthPaidSpendUsd: number;
  monthPaidTokens: number;
  monthPaidRequests: number;
}

const BUDGET_TTL_MS = 30_000;
const stateCache = new Map<string, BudgetState>();

export function invalidateAiBudgetCache(workspaceId?: string): void {
  if (!workspaceId) return stateCache.clear();
  stateCache.delete(workspaceId);
}

function monthStartIso(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0)).toISOString();
}

async function loadBudgetState(workspaceId: string, forceFresh = false): Promise<BudgetState> {
  const hit = stateCache.get(workspaceId);
  if (!forceFresh && hit && Date.now() - hit.at < BUDGET_TTL_MS) return hit;

  let monthlyLimitUsd: number | null = null;
  let preferredCurrency: BudgetCurrency = "INR";
  let alertThresholdPct = 80;
  let hardStop = true;
  let updatedAt: string | null = null;
  let monthPaidSpendUsd = 0;
  let monthPaidTokens = 0;
  let monthPaidRequests = 0;

  if (isSupabaseConfigured()) {
    const admin = createAdminClient();
    const [budgetRes, usageRes] = await Promise.all([
      admin
        .from("workspace_ai_budgets")
        .select("monthly_limit_usd, preferred_currency, alert_threshold_pct, hard_stop, updated_at")
        .eq("workspace_id", workspaceId)
        .maybeSingle()
        .then((r) => r, () => ({ data: null, error: null })),
      admin
        .from("ai_usage_events")
        .select("total_tokens, cost_usd")
        .eq("workspace_id", workspaceId)
        .in("source", ["google", "openai"])
        .gte("created_at", monthStartIso())
        .limit(20_000)
        .then((r) => r, () => ({ data: null, error: null })),
    ]);

    if (!budgetRes.error && budgetRes.data) {
      const b = budgetRes.data as Record<string, unknown>;
      monthlyLimitUsd = b.monthly_limit_usd === null || b.monthly_limit_usd === undefined ? null : Number(b.monthly_limit_usd);
      preferredCurrency = b.preferred_currency === "USD" ? "USD" : "INR";
      alertThresholdPct = Number(b.alert_threshold_pct ?? 80);
      hardStop = b.hard_stop === undefined ? true : Boolean(b.hard_stop);
      updatedAt = (b.updated_at as string | null) ?? null;
    }

    for (const r of (usageRes.data as Array<{ total_tokens?: number; cost_usd?: number | string }> | null) ?? []) {
      monthPaidRequests++;
      monthPaidTokens += Number(r.total_tokens ?? 0);
      monthPaidSpendUsd += Number(r.cost_usd ?? 0) || 0;
    }
  }

  const fresh: BudgetState = {
    at: Date.now(),
    monthlyLimitUsd,
    preferredCurrency,
    alertThresholdPct,
    hardStop,
    updatedAt,
    monthPaidSpendUsd,
    monthPaidTokens,
    monthPaidRequests,
  };
  stateCache.set(workspaceId, fresh);
  return fresh;
}

export async function getWorkspaceAiBudget(workspaceId: string, rateOverride?: number): Promise<WorkspaceAiBudgetDto> {
  const [st, rate] = await Promise.all([
    loadBudgetState(workspaceId, true),
    rateOverride ? Promise.resolve(rateOverride) : getUsdToInrRate(),
  ]);
  const monthPaidSpendInr = usdToInr(st.monthPaidSpendUsd, rate);
  const monthlyLimitInr = st.monthlyLimitUsd === null ? null : usdToInr(st.monthlyLimitUsd, rate);
  const percentUsed =
    st.monthlyLimitUsd !== null && st.monthlyLimitUsd > 0
      ? Math.min(999, Math.round((st.monthPaidSpendUsd / st.monthlyLimitUsd) * 1000) / 10)
      : st.monthlyLimitUsd === 0 && st.monthPaidSpendUsd > 0
        ? 100
        : null;
  const limitReached = st.monthlyLimitUsd !== null && st.monthPaidSpendUsd >= st.monthlyLimitUsd;
  return {
    monthlyLimitUsd: st.monthlyLimitUsd,
    monthlyLimitInr,
    preferredCurrency: st.preferredCurrency,
    alertThresholdPct: st.alertThresholdPct,
    hardStop: st.hardStop,
    monthPaidSpendUsd: Number(st.monthPaidSpendUsd.toFixed(6)),
    monthPaidSpendInr,
    monthPaidTokens: st.monthPaidTokens,
    monthPaidRequests: st.monthPaidRequests,
    percentUsed,
    limitReached,
    usdToInr: rate,
    updatedAt: st.updatedAt,
  };
}

/** Saves the workspace's monthly paid-model spend cap (converts INR input to canonical USD using live FX rate). */
export async function saveWorkspaceAiBudget(ctx: AuthContext, input: UpdateAiBudgetInput): Promise<WorkspaceAiBudgetDto> {
  requireWrite(ctx);
  const rate = await getUsdToInrRate();
  const limitUsd =
    input.monthlyLimit === null
      ? null
      : input.currency === "INR"
        ? Number(inrToUsd(input.monthlyLimit, rate).toFixed(4))
        : Number(input.monthlyLimit.toFixed(4));

  const { error } = await createAdminClient()
    .from("workspace_ai_budgets")
    .upsert(
      {
        workspace_id: ctx.workspaceId,
        monthly_limit_usd: limitUsd,
        preferred_currency: input.currency,
        alert_threshold_pct: input.alertThresholdPct,
        hard_stop: input.hardStop,
        updated_by: ctx.userId,
      },
      { onConflict: "workspace_id" },
    );
  if (error) throw new Error("Failed to save paid AI spend limit. Make sure migration 20260101002900 is applied.");
  invalidateAiBudgetCache(ctx.workspaceId);
  return getWorkspaceAiBudget(ctx.workspaceId, rate);
}

function resolveModelDisplayName(providerDisplayName: string, modelSlug?: string, modelName?: string): string {
  if (modelSlug) {
    const found = MODEL_CATALOG.find((m) => m.slug === modelSlug || m.apiModelId === modelSlug);
    if (found) return found.name;
  }
  if (modelName) {
    const found = MODEL_CATALOG.find((m) => m.apiModelId === modelName || m.slug === modelName);
    if (found) return found.name;
    return modelName;
  }
  return providerDisplayName;
}

/**
 * Guards every paid provider call (Google Gemini, OpenAI) against the workspace's configured monthly spend cap.
 * Once the spend limit is reached, the paid model is strictly blocked (no silent execution or fallback),
 * owners receive BOTH an in-app notification and a Brevo email naming the exact model, and callers (Playground
 * and Telegram bots) receive a clear HTTP 402 `PAID_SPEND_LIMIT_REACHED` message.
 * Free open-source providers (NVIDIA Build, Cloudflare Workers AI) are never blocked.
 */
export async function assertPaidSpendAllowed(
  provider: ProviderRecord,
  opts?: { workspaceId?: string; modelSlug?: string; modelName?: string },
): Promise<void> {
  if (!provider.isPaid) return;
  const ws = opts?.workspaceId ?? currentUsageScope()?.workspaceId;
  if (!ws || !isSupabaseConfigured()) return;
  const st = await loadBudgetState(ws);
  if (st.monthlyLimitUsd === null) return;
  if (st.monthPaidSpendUsd >= st.monthlyLimitUsd) {
    const rate = await getUsdToInrRate();
    const spentInr = usdToInr(st.monthPaidSpendUsd, rate);
    const limitInr = usdToInr(st.monthlyLimitUsd, rate);
    const spentStr = `${formatInr(spentInr)} (${formatUsd(st.monthPaidSpendUsd)})`;
    const capStr = `${formatInr(limitInr)} (${formatUsd(st.monthlyLimitUsd)})`;
    const modelLabel = resolveModelDisplayName(provider.displayName, opts?.modelSlug, opts?.modelName);
    void notifyOwners(ws, {
      kind: "paid_spend_limit_reached",
      emailKey: "billing",
      title: `Credit limit reached for ${modelLabel}`,
      body: `${modelLabel} (${provider.displayName}) has been paused because your monthly paid spend limit was reached (${spentStr} / ${capStr}). This model will not run in Playground, AI agents, or Telegram bots until you raise or remove your limit in Analytics.`,
      actionUrl: "/analytics",
      metadata: {
        model: modelLabel,
        provider: provider.displayName,
        spent: spentStr,
        limit: capStr,
      },
      dedupeHours: 6,
      dedupeByTitle: true,
    }).catch(() => undefined);
    throw new ApiError(
      402,
      "PAID_SPEND_LIMIT_REACHED",
      `Credit limit reached for ${modelLabel} (${spentStr} / ${capStr}). This paid model cannot be used right now — raise your spend limit in RelayNest Analytics or switch to a free model.`,
    );
  }
}

/** Updates cached spend after a paid call and sends both in-app notification + email once threshold or 100% is crossed. */
export async function recordPaidSpendNotification(
  workspaceId: string,
  addedCostUsd: number,
  modelSlug?: string,
): Promise<void> {
  invalidateAiBudgetCache(workspaceId);
  if (addedCostUsd <= 0 || !isSupabaseConfigured()) return;
  try {
    const st = await loadBudgetState(workspaceId, true);
    if (st.monthlyLimitUsd === null || st.monthlyLimitUsd <= 0) return;
    const pct = (st.monthPaidSpendUsd / st.monthlyLimitUsd) * 100;
    if (pct >= st.alertThresholdPct) {
      const rate = await getUsdToInrRate();
      const spentStr = `${formatInr(usdToInr(st.monthPaidSpendUsd, rate))} (${formatUsd(st.monthPaidSpendUsd)})`;
      const capStr = `${formatInr(usdToInr(st.monthlyLimitUsd, rate))} (${formatUsd(st.monthlyLimitUsd)})`;
      const modelLabel = resolveModelDisplayName("Paid AI", modelSlug);
      const reached = pct >= 100;
      await notifyOwners(workspaceId, {
        kind: reached ? "paid_spend_limit_reached" : "paid_spend_alert",
        emailKey: "billing",
        title: reached
          ? `Credit limit reached for ${modelLabel}`
          : `Paid AI spend reached ${Math.round(pct)}% of limit (${modelLabel})`,
        body: reached
          ? `${modelLabel} has reached your monthly paid spend limit (${spentStr} / ${capStr}) and is now paused across Playground and Telegram bots until you raise the limit in Analytics.`
          : `Monthly spend on paid models (latest: ${modelLabel}) is now ${spentStr} of your ${capStr} limit.`,
        actionUrl: "/analytics",
        metadata: {
          model: modelLabel,
          spent: spentStr,
          limit: capStr,
          percentUsed: `${Math.round(pct)}%`,
        },
        dedupeHours: 6,
        dedupeByTitle: true,
      });
    }
  } catch {
    // Non-fatal
  }
}
