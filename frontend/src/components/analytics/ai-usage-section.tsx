"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  Hash,
  IndianRupee,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { ModelSource } from "@backend/server/ai/model-catalog";
import { formatInr, formatUsd, inrToUsd, usdToInr } from "@backend/server/ai/pricing";
import type { BudgetCurrency, WorkspaceAiBudgetDto } from "@backend/server/services/ai-budget";
import type { AiUsageData } from "@backend/server/services/ai-usage";
import { TrendChart } from "@/components/charts/lazy-charts";
import { StatCard } from "@/components/dashboard/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type DisplayCurrency = "both" | "INR" | "USD";

const num = (n: number) => n.toLocaleString("en-US");

const providerLabel: Record<ModelSource, string> = {
  nvidia: "NVIDIA Build",
  vercel: "Vercel AI Gateway",
  google: "Google Gemini",
  openai: "OpenAI",
};

const originLabel: Record<string, string> = {
  playground: "Playground",
  agent: "AI agents & bots",
  knowledge: "Knowledge Base",
  api: "API",
};

const INR_PRESETS = [250, 500, 1000, 2500];
const USD_PRESETS = [5, 10, 25, 50];

function formatMoney(usdAmount: number, inrAmount: number, mode: DisplayCurrency): string {
  if (mode === "INR") return formatInr(inrAmount);
  if (mode === "USD") return formatUsd(usdAmount);
  return `${formatInr(inrAmount)} · ${formatUsd(usdAmount)}`;
}

/** Token usage, INR & USD cost metering, and paid-model monthly spend limit controls. */
export function AiUsageSection({ data, canWrite = true }: { data: AiUsageData; canWrite?: boolean }) {
  const [currency, setCurrency] = React.useState<DisplayCurrency>("both");
  const [budget, setBudget] = React.useState<WorkspaceAiBudgetDto>(data.budget);
  const [limitCurrency, setLimitCurrency] = React.useState<BudgetCurrency>(data.budget.preferredCurrency);
  const [limitInput, setLimitInput] = React.useState<string>(() => {
    if (data.budget.monthlyLimitUsd === null) return "";
    if (data.budget.preferredCurrency === "INR" && data.budget.monthlyLimitInr !== null) {
      return String(Math.round(data.budget.monthlyLimitInr));
    }
    return String(Number(data.budget.monthlyLimitUsd.toFixed(2)));
  });
  const [alertPct, setAlertPct] = React.useState<number>(data.budget.alertThresholdPct);
  const [hardStop, setHardStop] = React.useState<boolean>(data.budget.hardStop);
  const [savingBudget, setSavingBudget] = React.useState(false);

  const fxRate = budget.usdToInr || data.usdToInr;
  const ranges = [7, 30].filter((d) => d <= data.maxDays);
  const chart = data.daily.map((d) => ({ day: d.day.slice(5), value: d.tokens }));

  function handleCurrencySwitch(next: BudgetCurrency) {
    if (next === limitCurrency) return;
    const raw = Number(limitInput);
    if (limitInput.trim() !== "" && Number.isFinite(raw) && raw >= 0) {
      const converted = next === "INR" ? Math.round(usdToInr(raw, fxRate)) : Number(inrToUsd(raw, fxRate).toFixed(2));
      setLimitInput(String(converted));
    }
    setLimitCurrency(next);
  }

  async function saveBudget(remove = false) {
    if (!canWrite) return;
    let parsedLimit: number | null = null;
    if (!remove) {
      const trimmed = limitInput.trim();
      if (!trimmed) {
        toast.error("Enter a monthly spend limit, or click Remove Limit.");
        return;
      }
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) {
        toast.error("Spend limit must be a valid non-negative number.");
        return;
      }
      parsedLimit = n;
    }

    setSavingBudget(true);
    try {
      const res = await api<{ budget: WorkspaceAiBudgetDto }>("/api/v1/analytics/budget", {
        method: "PUT",
        body: {
          monthlyLimit: parsedLimit,
          currency: limitCurrency,
          alertThresholdPct: alertPct,
          hardStop,
        },
      });
      if (!res.ok) {
        toast.error(res.message || "Could not save spend limit.");
        return;
      }
      setBudget(res.data.budget);
      if (remove) {
        setLimitInput("");
        toast.success("Monthly paid AI spend limit removed.");
      } else {
        const label =
          limitCurrency === "INR"
            ? `${formatInr(parsedLimit!)} (${formatUsd(inrToUsd(parsedLimit!, fxRate))})`
            : `${formatUsd(parsedLimit!)} (${formatInr(usdToInr(parsedLimit!, fxRate))})`;
        toast.success(`Paid AI spend limit saved: ${label}/month.`);
      }
    } finally {
      setSavingBudget(false);
    }
  }

  const parsedDraft = Number(limitInput);
  const hasDraft = limitInput.trim() !== "" && Number.isFinite(parsedDraft) && parsedDraft >= 0;
  const draftCounterpart = hasDraft
    ? limitCurrency === "INR"
      ? `≈ ${formatUsd(inrToUsd(parsedDraft, fxRate))} / month`
      : `≈ ${formatInr(usdToInr(parsedDraft, fxRate))} / month`
    : null;

  const pct = budget.percentUsed ?? 0;
  const clampedBar = Math.min(100, Math.max(0, pct));
  const limitTone = budget.limitReached
    ? "danger"
    : pct >= budget.alertThresholdPct
      ? "warning"
      : budget.monthlyLimitUsd !== null
        ? "success"
        : "neutral";

  const budgetStatValue =
    budget.monthlyLimitUsd === null
      ? "Unlimited"
      : currency === "USD"
        ? `${formatUsd(budget.monthPaidSpendUsd)} / ${formatUsd(budget.monthlyLimitUsd)}`
        : `${formatInr(budget.monthPaidSpendInr)} / ${formatInr(budget.monthlyLimitInr ?? 0)}`;

  return (
    <section aria-label="AI usage" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight">AI Usage, Token Charges &amp; Spend Limit</h2>
          <p className="text-sm text-foreground/75">
            Tokens and estimated charges in INR (₹) and USD ($) across Playground, AI agents, Telegram bots &amp; Knowledge Base. Last {data.days} days &middot; 1 USD = ₹{fxRate.toFixed(2)}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Display currency" className="flex rounded-lg border border-border bg-surface p-0.5 text-xs font-semibold">
            {(
              [
                ["both", "₹ & $"],
                ["INR", "₹ INR"],
                ["USD", "$ USD"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCurrency(id)}
                className={cn("rounded-md px-2.5 py-1.5 transition", currency === id ? "btn-primary-bg text-white" : "text-muted hover:text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
          {ranges.length > 1 && (
            <div role="group" aria-label="AI usage range" className="flex rounded-lg border border-border p-0.5 text-xs font-semibold">
              {ranges.map((d) => (
                <Link
                  key={d}
                  href={`?range=${d}`}
                  scroll={false}
                  aria-current={data.days === d}
                  className={cn("rounded-md px-3 py-1.5", data.days === d ? "btn-primary-bg text-white" : "text-muted")}
                >
                  {d} days
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Model requests"
          value={num(data.totals.requests)}
          icon={<Zap />}
          tone="primary"
          subtle
          hint={
            data.totals.paidRequests > 0
              ? `${num(data.totals.paidRequests)} paid · ${num(data.totals.requests - data.totals.paidRequests)} free`
              : "All calls on free open-source tier"
          }
        />
        <StatCard
          label="Tokens used"
          value={num(data.totals.totalTokens)}
          icon={<Hash />}
          tone="info"
          subtle
          hint={`${num(data.totals.promptTokens)} in · ${num(data.totals.completionTokens)} out (${num(data.totals.paidTokens)} paid)`}
        />
        <StatCard
          label={`Charged (${data.days}d)`}
          value={formatMoney(data.totals.costUsd, data.totals.costInr, currency)}
          icon={currency === "USD" ? <Coins /> : <IndianRupee />}
          tone={data.totals.paidCostUsd > 0 ? "warning" : "success"}
          subtle
          hint={`Paid APIs: ${formatInr(data.totals.paidCostInr)} (${formatUsd(data.totals.paidCostUsd)}). Free models = ₹0.`}
        />
        <StatCard
          label="Monthly paid budget"
          value={budgetStatValue}
          icon={budget.limitReached ? <ShieldAlert /> : <Cpu />}
          tone={budget.limitReached ? "danger" : budget.monthlyLimitUsd !== null ? "cyan" : "primary"}
          subtle
          hint={
            budget.monthlyLimitUsd === null
              ? `Month spend: ${formatInr(budget.monthPaidSpendInr)} (${formatUsd(budget.monthPaidSpendUsd)})`
              : `${pct.toFixed(1)}% used this month · ${budget.hardStop ? "Hard stop ON" : "Alert only"}`
          }
        />
      </div>

      {/* Paid AI Monthly Spend Limit Panel */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold">Paid Model Monthly Spend Limit</h3>
              <Badge tone={limitTone} dot>
                {budget.limitReached
                  ? "Limit Reached"
                  : budget.monthlyLimitUsd !== null
                    ? `${pct.toFixed(1)}% Used`
                    : "No Cap Set"}
              </Badge>
              {budget.hardStop && budget.monthlyLimitUsd !== null && (
                <Badge tone="info">
                  <ShieldCheck className="size-3" aria-hidden /> Hard-stop active
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted">
              Set a monthly credit spend limit for paid BYOK models (Google Gemini &amp; OpenAI). Once the limit is reached, the paid model immediately stops working across Playground, AI agents, and Telegram bots — and RelayNest sends an email, an in-app notification, and a clear limit-reached reply on Telegram.
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-semibold text-foreground">
              This month&apos;s paid spend: {formatInr(budget.monthPaidSpendInr)} ({formatUsd(budget.monthPaidSpendUsd)})
            </p>
            <p className="text-muted">
              {num(budget.monthPaidRequests)} paid calls &middot; {num(budget.monthPaidTokens)} paid tokens
            </p>
          </div>
        </div>

        {/* Spend Progress Bar */}
        {budget.monthlyLimitUsd !== null && (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground/85">
                {formatInr(budget.monthPaidSpendInr)} ({formatUsd(budget.monthPaidSpendUsd)}) spent
              </span>
              <span className="text-muted">
                Cap: {formatInr(budget.monthlyLimitInr ?? 0)} ({formatUsd(budget.monthlyLimitUsd)})
              </span>
            </div>
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  budget.limitReached
                    ? "bg-danger"
                    : pct >= budget.alertThresholdPct
                      ? "bg-warn"
                      : "bg-gradient-to-r from-[#7C5CFF] to-[#22D3EE]",
                )}
                style={{ width: `${clampedBar}%` }}
              />
              <span
                className="pointer-events-none absolute top-0 h-full w-0.5 bg-foreground/50"
                style={{ left: `${Math.min(99, budget.alertThresholdPct)}%` }}
                title={`Alert threshold: ${budget.alertThresholdPct}%`}
              />
            </div>
            {budget.limitReached && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-danger">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                {budget.hardStop
                  ? "Paid Gemini & OpenAI calls are currently paused until you raise this limit or the next billing month begins."
                  : "Monthly spend exceeded your target. Enable Hard-Stop below to automatically pause paid API calls."}
              </p>
            )}
          </div>
        )}

        {/* Controls */}
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-border/60 pt-4 lg:grid-cols-[1.2fr_auto_auto]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Limit currency" className="flex rounded-lg border border-border bg-surface-2 p-0.5 text-xs font-semibold">
                {(["INR", "USD"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={!canWrite}
                    onClick={() => handleCurrencySwitch(c)}
                    className={cn(
                      "rounded-md px-2.5 py-1 transition",
                      limitCurrency === c ? "btn-primary-bg text-white" : "text-muted hover:text-foreground",
                    )}
                  >
                    {c === "INR" ? "₹ INR" : "$ USD"}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 min-w-[160px] max-w-[240px]">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-muted">
                  {limitCurrency === "INR" ? "₹" : "$"}
                </span>
                <Input
                  type="number"
                  min={0}
                  step={limitCurrency === "INR" ? "50" : "1"}
                  value={limitInput}
                  disabled={!canWrite || savingBudget}
                  onChange={(e) => setLimitInput(e.target.value)}
                  placeholder={limitCurrency === "INR" ? "e.g. 500" : "e.g. 10"}
                  className="pl-7"
                  aria-label="Monthly paid model spend limit"
                />
              </div>
              {draftCounterpart && <span className="text-xs font-medium text-muted">{draftCounterpart}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted">Quick cap:</span>
              {(limitCurrency === "INR" ? INR_PRESETS : USD_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!canWrite || savingBudget}
                  onClick={() => setLimitInput(String(preset))}
                  className="rounded-md border border-border bg-surface-2/80 px-2 py-0.5 text-[11px] font-semibold text-foreground/85 transition hover:border-lavender/60 hover:bg-primary/10"
                >
                  {limitCurrency === "INR" ? `₹${preset.toLocaleString("en-IN")}` : `$${preset}`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Alert at</p>
              <div className="flex gap-1">
                {[50, 80, 90].map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={!canWrite || savingBudget}
                    onClick={() => setAlertPct(p)}
                    className={cn(
                      "rounded-md border px-2 py-1 text-xs font-semibold transition",
                      alertPct === p ? "border-primary/60 bg-primary/20 text-foreground" : "border-border text-muted hover:text-foreground",
                    )}
                  >
                    {p}%
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <Switch
                checked={hardStop}
                disabled={!canWrite || savingBudget}
                onCheckedChange={setHardStop}
                label="Hard stop paid models at spend limit"
              />
              <div>
                <p className="text-xs font-semibold">Hard-stop paid APIs</p>
                <p className="text-[11px] text-muted">Block at 100% (free stays on)</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 lg:justify-end">
            <Button size="sm" disabled={!canWrite || savingBudget} onClick={() => void saveBudget(false)}>
              {savingBudget ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <CheckCircle2 className="size-3.5" aria-hidden />}
              Save Limit
            </Button>
            {budget.monthlyLimitUsd !== null && canWrite && (
              <Button size="sm" variant="outline" disabled={savingBudget} onClick={() => void saveBudget(true)}>
                <Trash2 className="size-3.5" aria-hidden />
                Remove
              </Button>
            )}
          </div>
        </div>
      </Card>

      {data.totals.requests === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">
          No model calls in this period yet. Usage and INR/USD token charges appear as soon as you run a model in Playground or an AI agent replies on Telegram.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.4fr_1fr]">
          <Card>
            <CardHeader title="Tokens per day" as="h3" />
            <div className="px-3 pb-4">
              <TrendChart id="aitok" label="Tokens per day" color="#22D3EE" data={chart} />
            </div>
          </Card>

          <Card>
            <CardHeader title="By provider (INR & USD)" as="h3" />
            <ul className="space-y-3 px-5 pb-5">
              {data.byProvider.map((p) => (
                <li key={p.source} className="panel flex items-center gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold">{providerLabel[p.source]}</p>
                      <Badge tone={p.isPaid ? "warning" : "success"} className="text-[10px]">
                        {p.isPaid ? "Paid BYOK" : "Free"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted">
                      {num(p.requests)} requests &middot; {num(p.tokens)} tokens
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    {(currency === "both" || currency === "INR") && (
                      <p className="text-sm font-bold">{formatInr(p.costInr)}</p>
                    )}
                    {(currency === "both" || currency === "USD") && (
                      <p className={cn(currency === "USD" ? "text-sm font-bold" : "text-xs text-muted")}>{formatUsd(p.costUsd)}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t border-border/60 px-5 py-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">By feature</p>
              <ul className="space-y-1.5 text-sm">
                {data.byOrigin.map((o) => (
                  <li key={o.origin} className="flex items-center justify-between gap-2">
                    <span>{originLabel[o.origin] ?? o.origin}</span>
                    <span className="tabular-nums text-foreground/80">
                      {num(o.tokens)} tok &middot; {formatMoney(o.costUsd, o.costInr, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader title="Token usage & charges by model" as="h3" />
            <div className="overflow-x-auto px-5 pb-5">
              <table className="rn-table min-w-[680px]">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Provider</th>
                    <th>Billing</th>
                    <th className="text-right">Requests</th>
                    <th className="text-right">Input / Output Tokens</th>
                    <th className="text-right">Charged (₹ INR)</th>
                    <th className="text-right">Charged ($ USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byModel.map((m) => (
                    <tr key={`${m.source}:${m.slug}`}>
                      <td className="font-semibold">{m.slug}</td>
                      <td>{providerLabel[m.source]}</td>
                      <td>
                        <Badge tone={m.isPaid ? "warning" : "success"} className="text-[11px]">
                          {m.isPaid ? "Paid" : "Free"}
                        </Badge>
                      </td>
                      <td className="text-right tabular-nums">{num(m.requests)}</td>
                      <td className="text-right tabular-nums">
                        <span className="font-medium">{num(m.tokens)}</span>
                        <span className="ml-1.5 text-xs text-muted">
                          ({num(m.promptTokens)} / {num(m.completionTokens)})
                        </span>
                      </td>
                      <td className="text-right font-semibold tabular-nums">{formatInr(m.costInr)}</td>
                      <td className="text-right tabular-nums text-muted">{formatUsd(m.costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {data.gateway && (
        <Card className="flex flex-wrap items-center gap-4 p-4 text-sm">
          <Badge tone="info">Platform admin</Badge>
          <span>
            Vercel AI Gateway account: <strong>{formatUsd(data.gateway.balance)}</strong> credit left,{" "}
            <strong>{formatUsd(data.gateway.totalUsed)}</strong> used in total (all workspaces).
          </span>
        </Card>
      )}
    </section>
  );
}
