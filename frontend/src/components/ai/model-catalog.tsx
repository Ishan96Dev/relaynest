"use client";
import { AlertTriangle, Box, CheckCircle2, ExternalLink, KeyRound, LayoutGrid, Loader2, Lock, RefreshCw, Search, ShieldCheck, Sparkles, Tag, Trash2, XCircle, Zap } from "lucide-react";
import * as React from "react";
import type { ModelDto, ModelSource, ProviderKeyValidationStatus, ProviderStatusDto } from "@backend/server/ai/model-catalog";
import { ModelCard } from "@/components/ai/model-card";
import { ModelDetail } from "@/components/ai/model-detail";
import { ProviderMark } from "@/components/ai/provider-mark";
import { StatCard } from "@/components/dashboard/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconTile } from "@/components/ui/icon-tile";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/page-header";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { FILTERS, matchesFilter, matchesQuery, type FilterId } from "@/lib/model-format";
import { cn } from "@/lib/utils";

const DESKTOP = "(min-width: 1280px)";

function subscribe(cb: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** True when the side panel fits next to the list (xl and up); below that, details open in a dialog. */
function useIsDesktop() {
  return React.useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches, () => true);
}

const chip = "rounded-lg border px-3 py-1.5 text-sm font-medium transition";
const chipOn = "border-transparent btn-primary-bg text-white";
const chipOff = "border-border bg-surface-2/70 text-foreground/85 hover:border-lavender/60 hover:bg-primary/10";

interface KeyCheckResult {
  valid: boolean;
  active: boolean;
  status: ProviderKeyValidationStatus;
  message: string;
  latencyMs: number;
  checkedAt: string;
}

function clientFormatHint(source: ModelSource, value: string): { ok: boolean; text: string } | null {
  const v = value.trim();
  if (!v) return null;
  if (/\s/.test(v)) return { ok: false, text: "API keys cannot contain spaces or newlines." };
  if (v.length < 16) return { ok: false, text: "Key looks too short — paste the full API key." };
  if (source === "openai" && !v.startsWith("sk-")) return { ok: false, text: 'OpenAI keys start with "sk-".' };
  if (source === "google" && !v.startsWith("AIza")) return { ok: false, text: 'Google Gemini keys start with "AIza".' };
  if (source === "nvidia" && !v.startsWith("nvapi-")) return { ok: false, text: 'NVIDIA keys start with "nvapi-".' };
  return { ok: true, text: "Format looks valid — click Test Key or Verify & Save to check live." };
}

function formatCheckedAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function ModelCatalog({ models: initial, providers: initialProviders = [], demo }: { models: ModelDto[]; providers?: ProviderStatusDto[]; demo: boolean }) {
  const [models, setModels] = React.useState(initial);
  const [providerStatuses, setProviderStatuses] = React.useState<ProviderStatusDto[]>(initialProviders);
  const [q, setQ] = React.useState("");
  const [filter, setFilter] = React.useState<FilterId>("all");
  const [provider, setProvider] = React.useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = React.useState<string | null>(() => (initial.find((m) => m.isFeatured) ?? initial[0])?.slug ?? null);
  const [dialog, setDialog] = React.useState(false);
  const [notice, setNotice] = React.useState<string>();
  const [keyModalSource, setKeyModalSource] = React.useState<ModelSource | null>(null);
  const [keyInput, setKeyInput] = React.useState("");
  const [keyBusy, setKeyBusy] = React.useState(false);
  const [verifyBusy, setVerifyBusy] = React.useState(false);
  const [verifyingAll, setVerifyingAll] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string>();
  const [liveCheck, setLiveCheck] = React.useState<KeyCheckResult | null>(null);
  const desktop = useIsDesktop();

  const selected = models.find((m) => m.slug === selectedSlug) ?? null;
  const paidProviders = React.useMemo(() => providerStatuses.filter((p) => p.requiresUserKey || p.isPaid), [providerStatuses]);
  const keyModalProvider = React.useMemo(() => providerStatuses.find((p) => p.source === keyModalSource) ?? null, [providerStatuses, keyModalSource]);
  const formatHint = React.useMemo(() => (keyModalSource ? clientFormatHint(keyModalSource, keyInput) : null), [keyModalSource, keyInput]);

  function openKeyModal(source: ModelSource) {
    setKeyModalSource(source);
    setKeyInput("");
    setKeyError(undefined);
    setLiveCheck(null);
  }

  async function testKey(source: ModelSource, candidate?: string) {
    if (verifyBusy || keyBusy) return;
    if (demo) return setKeyError("Demo mode: connect Supabase to verify provider API keys live.");
    setVerifyBusy(true);
    setKeyError(undefined);
    const r = await api<{ validation: KeyCheckResult; provider: ProviderStatusDto | null; models?: ModelDto[] }>(
      `/api/v1/models/providers/${source}/verify`,
      { method: "POST", body: candidate?.trim() ? { apiKey: candidate.trim() } : {} },
    );
    setVerifyBusy(false);
    if (!r.ok) {
      setKeyError(r.message);
      return;
    }
    setLiveCheck(r.data.validation);
    if (r.data.provider) {
      setProviderStatuses((prev) => prev.map((p) => (p.source === source ? r.data.provider! : p)));
    }
    if (r.data.models) {
      setModels(r.data.models);
    }
    if (r.data.validation.status === "valid") {
      toast.success(`${r.data.validation.message} (${r.data.validation.latencyMs} ms)`);
    } else if (r.data.validation.status === "quota_exceeded") {
      toast.info(r.data.validation.message);
    } else {
      toast.error(r.data.validation.message);
    }
  }

  async function verifyAllConnected() {
    if (verifyingAll || demo) return;
    const targets = paidProviders.filter((p) => p.configured);
    if (!targets.length) return;
    setVerifyingAll(true);
    let latestModels: ModelDto[] | null = null;
    for (const p of targets) {
      const r = await api<{ validation: KeyCheckResult; provider: ProviderStatusDto | null; models?: ModelDto[] }>(
        `/api/v1/models/providers/${p.source}/verify`,
        { method: "POST", body: {} },
      );
      if (r.ok) {
        if (r.data.provider) {
          setProviderStatuses((prev) => prev.map((x) => (x.source === p.source ? r.data.provider! : x)));
        }
        if (r.data.models) latestModels = r.data.models;
      }
    }
    if (latestModels) setModels(latestModels);
    setVerifyingAll(false);
    toast.info(`Verified ${targets.length} connected provider ${targets.length === 1 ? "key" : "keys"}.`);
  }

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    if (!keyModalSource || keyBusy) return;
    if (demo) return setKeyError("Demo mode: connect Supabase to save workspace API keys.");
    const trimmed = keyInput.trim();
    if (trimmed.length < 10) return setKeyError("Paste a valid API key (at least 10 characters).");
    setKeyBusy(true);
    setKeyError(undefined);
    setLiveCheck(null);
    const r = await api<{ provider: ProviderStatusDto; validation: KeyCheckResult; models: ModelDto[] }>(`/api/v1/models/providers/${keyModalSource}/key`, {
      method: "PUT",
      body: { apiKey: trimmed },
    });
    setKeyBusy(false);
    if (!r.ok) {
      setKeyError(r.message);
      setLiveCheck({
        valid: r.status === 402,
        active: false,
        status: r.status === 402 ? "quota_exceeded" : "invalid",
        message: r.message,
        latencyMs: 0,
        checkedAt: new Date().toISOString(),
      });
      return;
    }
    setProviderStatuses((prev) => prev.map((p) => (p.source === keyModalSource ? r.data.provider : p)));
    setModels(r.data.models);
    setKeyInput("");
    setLiveCheck(null);
    setKeyModalSource(null);
    toast.success(`${r.data.provider.displayName} API key verified (${r.data.validation.latencyMs} ms) & models unlocked!`);
  }

  async function removeKey(source: ModelSource) {
    if (keyBusy || demo) return;
    setKeyBusy(true);
    setKeyError(undefined);
    const r = await api<{ provider: ProviderStatusDto; models: ModelDto[] }>(`/api/v1/models/providers/${source}/key`, {
      method: "DELETE",
    });
    setKeyBusy(false);
    if (!r.ok) return setKeyError(r.message);
    setProviderStatuses((prev) => prev.map((p) => (p.source === source ? r.data.provider : p)));
    setModels(r.data.models);
    setLiveCheck(null);
    setKeyModalSource(null);
    toast.info(`${r.data.provider.displayName} API key removed.`);
  }

  const providers = React.useMemo(() => {
    const map = new Map<string, { key: string; name: string }>();
    for (const m of models) if (!map.has(m.providerKey)) map.set(m.providerKey, { key: m.providerKey, name: m.providerName });
    return [...map.values()];
  }, [models]);

  const stats = React.useMemo(() => ({
    total: models.length,
    providers: providers.length,
    free: models.filter((m) => m.isFree).length,
    open: models.filter((m) => m.isOpenSource).length,
  }), [models, providers.length]);

  const filtering = q.trim() !== "" || filter !== "all" || provider !== null;
  const results = React.useMemo(
    () => models.filter((m) => matchesFilter(m, filter) && (!provider || m.providerKey === provider) && matchesQuery(m, q)),
    [models, filter, provider, q],
  );
  const featured = results.filter((m) => m.isFeatured);
  const rest = results.filter((m) => !m.isFeatured);

  function select(m: ModelDto) {
    setSelectedSlug(m.slug);
    if (!desktop) setDialog(true);
  }

  async function toggleFavorite(m: ModelDto) {
    const next = !m.favorite;
    setNotice(undefined);
    setModels((all) => all.map((x) => (x.slug === m.slug ? { ...x, favorite: next } : x)));
    if (demo) return; // demo mode has no account to save to
    try {
      const res = await fetch(`/api/v1/models/${encodeURIComponent(m.slug)}/favorite`, { method: next ? "PUT" : "DELETE" });
      if (!res.ok) throw new Error("failed");
    } catch {
      setModels((all) => all.map((x) => (x.slug === m.slug ? { ...x, favorite: !next } : x)));
      setNotice("Could not update your favorites. Try again.");
    }
  }

  const grid = (list: ModelDto[], compact: boolean) => (
    <ul className={cn("grid grid-cols-1 gap-4", compact ? "@lg:grid-cols-2 @3xl:grid-cols-3" : "@xl:grid-cols-2")}>
      {list.map((m) => (
        <li key={m.slug} className="min-w-0">
          <ModelCard model={m} compact={compact} selected={desktop && m.slug === selectedSlug} onSelect={select} onToggleFavorite={toggleFavorite} onConfigureKey={openKeyModal} />
        </li>
      ))}
    </ul>
  );

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(400px,480px)]">
      <div className="@container min-w-0 space-y-5">
        <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
          <StatCard label="Total Models" value={String(stats.total)} icon={<Box />} tone="primary" />
          <StatCard label="Providers" value={String(stats.providers)} icon={<LayoutGrid />} tone="info" />
          <StatCard label="Free Models" value={String(stats.free)} icon={<Tag />} tone="warning" />
          <StatCard label="Open Source" value={String(stats.open)} icon={<Zap />} tone="primary" />
        </div>

        {paidProviders.length > 0 && (
          <Card className="border-primary/25 bg-gradient-to-r from-surface to-surface-2/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <IconTile tone="amber" size="md"><KeyRound /></IconTile>
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold leading-tight">Paid Provider API Keys (BYOK)</h2>
                  <p className="text-xs text-muted">
                    Free open-source models work out of the box. Keys are verified live against the provider before unlocking models and synced encrypted in Supabase.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {paidProviders.map((p) => {
                  const isValid = p.configured && p.validationStatus === "valid";
                  const isInvalid = p.configured && p.validationStatus === "invalid";
                  const isQuota = p.configured && p.validationStatus === "quota_exceeded";
                  const tip = p.validationMessage
                    ? `${p.validationMessage}${p.latencyMs ? ` (${p.latencyMs} ms)` : ""}${p.validatedAt ? ` · checked ${formatCheckedAgo(p.validatedAt)}` : ""}`
                    : `Configure ${p.displayName} API key`;
                  return (
                    <button
                      key={p.source}
                      type="button"
                      title={tip}
                      onClick={() => openKeyModal(p.source)}
                      className={cn(
                        "inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition",
                        isValid
                          ? "border-success/50 bg-success/10 text-ok hover:border-success"
                          : isInvalid
                            ? "border-danger/50 bg-danger/10 text-bad hover:border-danger"
                            : isQuota
                              ? "border-warning/50 bg-warning/10 text-warn hover:border-warning"
                              : "border-border bg-surface-2/80 text-foreground hover:border-lavender/60",
                      )}
                    >
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          isValid ? "bg-success shadow-[0_0_8px_rgb(var(--rn-success))]" : isInvalid ? "bg-danger" : isQuota ? "bg-warning" : "bg-muted/60",
                        )}
                        aria-hidden
                      />
                      <ProviderMark providerKey={p.source === "google" ? "google" : p.source} name={p.displayName} size="sm" className="size-5 rounded-md" />
                      <span>{p.displayName}</span>
                      {isValid ? (
                        <Badge tone="success" className="rounded-full text-[10px]">
                          <CheckCircle2 className="size-3" aria-hidden />
                          Active{p.keyHint ? ` · ${p.keyHint}` : ""}
                        </Badge>
                      ) : isInvalid ? (
                        <Badge tone="danger" className="rounded-full text-[10px]">
                          <XCircle className="size-3" aria-hidden />
                          Invalid Key
                        </Badge>
                      ) : isQuota ? (
                        <Badge tone="warning" className="rounded-full text-[10px]">
                          <AlertTriangle className="size-3" aria-hidden />
                          Quota Limit
                        </Badge>
                      ) : p.configured ? (
                        <Badge tone="info" className="rounded-full text-[10px]">
                          Saved{p.keyHint ? ` · ${p.keyHint}` : ""}
                        </Badge>
                      ) : (
                        <Badge tone="warning" className="rounded-full text-[10px]">
                          <Lock className="size-3" aria-hidden />
                          Add Key
                        </Badge>
                      )}
                    </button>
                  );
                })}
                {paidProviders.some((p) => p.configured) && !demo && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={verifyingAll}
                    onClick={() => void verifyAllConnected()}
                    title="Re-verify connected provider keys live"
                  >
                    <RefreshCw className={cn("size-3.5", verifyingAll && "animate-spin")} aria-hidden />
                    {verifyingAll ? "Checking..." : "Verify"}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        )}

        <Input aria-label="Search models" icon={<Search />} className="h-12" placeholder="Search models by name, provider or capability..." value={q} onChange={(e) => setQ(e.target.value)} />

        <div role="group" aria-label="Filter models" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={cn(chip, filter === f.id ? chipOn : chipOff)}>{f.label}</button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-foreground/85">Providers:</span>
          {providers.map((p) => (
            <button key={p.key} type="button" aria-pressed={provider === p.key} onClick={() => setProvider((cur) => (cur === p.key ? null : p.key))}
              className={cn(chip, "flex items-center gap-2 py-1", provider === p.key ? "border-lavender bg-primary/20 text-foreground" : chipOff)}>
              <ProviderMark providerKey={p.key} name={p.name} size="sm" className="size-6 rounded-md text-[10px]" />{p.name}
            </button>
          ))}
        </div>

        <p role="status" aria-live="polite" className="sr-only">{results.length} models shown</p>
        {notice && <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 p-2 text-sm text-bad">{notice}</p>}

        {results.length === 0 ? (
          <Card><EmptyState title="No models match your filters" description="Try a different search, provider or category." icon={<Search className="size-10" />} /></Card>
        ) : filtering ? (
          <section aria-labelledby="results-title">
            <h2 id="results-title" className="mb-3 text-xl font-extrabold">Results <span className="text-base font-medium text-muted">({results.length})</span></h2>
            {grid(results, true)}
          </section>
        ) : (
          <>
            {featured.length > 0 && (
              <section aria-labelledby="featured-title">
                <div className="mb-3 flex items-center gap-3">
                  <IconTile tone="primary" size="md"><Sparkles /></IconTile>
                  <div>
                    <h2 id="featured-title" className="text-xl font-extrabold leading-tight">Featured Models</h2>
                    <p className="text-sm text-muted">Handpicked models for high-performance AI applications.</p>
                  </div>
                </div>
                {grid(featured, false)}
              </section>
            )}
            {rest.length > 0 && (
              <section aria-labelledby="more-title">
                <h2 id="more-title" className="mb-3 text-xl font-extrabold">More Models</h2>
                {grid(rest, true)}
              </section>
            )}
          </>
        )}
      </div>

      {desktop && (
        <aside aria-label="Model details" className="card sticky top-[88px] max-h-[calc(100vh-110px)] overflow-y-auto p-5">
          {selected ? (
            <ModelDetail model={selected} onClose={() => setSelectedSlug(null)} onToggleFavorite={toggleFavorite} onConfigureKey={openKeyModal} />
          ) : (
            <EmptyState title="Select a model" description="Choose View Details on a model to see its specs, capabilities and an API example." icon={<Box className="size-10" />} />
          )}
        </aside>
      )}

      {!desktop && selected && (
        <Modal open={dialog} onClose={() => setDialog(false)} title="Model details" className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <ModelDetail model={selected} onToggleFavorite={toggleFavorite} onConfigureKey={openKeyModal} />
        </Modal>
      )}

      <Modal
        open={Boolean(keyModalProvider)}
        onClose={() => { if (!keyBusy && !verifyBusy) setKeyModalSource(null); }}
        title={keyModalProvider ? `${keyModalProvider.displayName} API Key` : "Provider API Key"}
        className="max-w-lg"
      >
        {keyModalProvider && (
          <form onSubmit={saveKey} className="space-y-4">
            <p className="text-sm text-foreground/85">
              Connect your workspace&apos;s <span className="font-semibold">{keyModalProvider.displayName}</span> API key to unlock its {keyModalProvider.modelCount === 1 ? "model" : `${keyModalProvider.modelCount} models`} in Playground, AI Agent Bots, and automatic image fallback. Keys are verified live and encrypted at rest in Supabase.
            </p>
            {keyModalProvider.configured && (
              <div
                className={cn(
                  "space-y-2 rounded-xl border px-3.5 py-3 text-xs",
                  keyModalProvider.validationStatus === "valid"
                    ? "border-success/40 bg-success/10 text-ok"
                    : keyModalProvider.validationStatus === "invalid"
                      ? "border-danger/40 bg-danger/10 text-bad"
                      : keyModalProvider.validationStatus === "quota_exceeded"
                        ? "border-warning/40 bg-warning/10 text-warn"
                        : "border-border bg-surface-2/70 text-foreground/85",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-bold">
                    {keyModalProvider.validationStatus === "valid" ? (
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                    ) : keyModalProvider.validationStatus === "invalid" ? (
                      <XCircle className="size-4 shrink-0" aria-hidden />
                    ) : keyModalProvider.validationStatus === "quota_exceeded" ? (
                      <AlertTriangle className="size-4 shrink-0" aria-hidden />
                    ) : (
                      <ShieldCheck className="size-4 shrink-0" aria-hidden />
                    )}
                    {keyModalProvider.validationStatus === "valid"
                      ? "Active & Verified"
                      : keyModalProvider.validationStatus === "invalid"
                        ? "Invalid / Revoked Key"
                        : keyModalProvider.validationStatus === "quota_exceeded"
                          ? "Quota / Billing Limit"
                          : "Saved (Not verified yet)"}
                    {keyModalProvider.keyHint && <span className="font-mono opacity-80">({keyModalProvider.keyHint})</span>}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={verifyBusy || keyBusy || demo}
                      onClick={() => void testKey(keyModalProvider.source)}
                    >
                      <RefreshCw className={cn("size-3.5", verifyBusy && "animate-spin")} aria-hidden />
                      {verifyBusy ? "Checking..." : "Re-verify"}
                    </Button>
                    {keyModalProvider.via === "workspace" && (
                      <Button type="button" variant="ghost" size="sm" disabled={keyBusy || verifyBusy} onClick={() => void removeKey(keyModalProvider.source)}>
                        <Trash2 className="size-3.5" aria-hidden />Remove
                      </Button>
                    )}
                  </div>
                </div>
                {keyModalProvider.validationMessage && (
                  <p className="opacity-90">{keyModalProvider.validationMessage}</p>
                )}
                <p className="text-[11px] opacity-75">
                  Source: {keyModalProvider.via === "workspace" ? "Workspace Supabase Key" : `Server env (${keyModalProvider.envKeyName})`}
                  {keyModalProvider.validatedAt ? ` · Checked ${formatCheckedAgo(keyModalProvider.validatedAt)}` : ""}
                  {keyModalProvider.latencyMs ? ` · ${keyModalProvider.latencyMs} ms` : ""}
                </p>
              </div>
            )}

            <Field
              label={`${keyModalProvider.displayName} API Key (${keyModalProvider.envKeyName})`}
              htmlFor="provider-api-key"
              required
              error={keyError}
              hint="Validated live against the provider's API before saving. Never displayed again after saving."
            >
              <Input
                id="provider-api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={keyModalProvider.source === "openai" ? "sk-..." : "AIza..."}
                value={keyInput}
                onChange={(e) => { setKeyInput(e.target.value); setKeyError(undefined); setLiveCheck(null); }}
              />
            </Field>

            {formatHint && !liveCheck && !keyError && (
              <p className={cn("flex items-center gap-1.5 text-xs font-medium", formatHint.ok ? "text-ok" : "text-warn")}>
                {formatHint.ok ? <CheckCircle2 className="size-3.5 shrink-0" aria-hidden /> : <AlertTriangle className="size-3.5 shrink-0" aria-hidden />}
                {formatHint.text}
              </p>
            )}

            {liveCheck && (
              <div
                role="status"
                className={cn(
                  "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium",
                  liveCheck.status === "valid"
                    ? "border-success/40 bg-success/10 text-ok"
                    : liveCheck.status === "quota_exceeded"
                      ? "border-warning/40 bg-warning/10 text-warn"
                      : "border-danger/40 bg-danger/10 text-bad",
                )}
              >
                {liveCheck.status === "valid" ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
                ) : liveCheck.status === "quota_exceeded" ? (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {liveCheck.status === "valid"
                      ? `Valid & Active${liveCheck.latencyMs ? ` · ${liveCheck.latencyMs} ms` : ""}`
                      : liveCheck.status === "quota_exceeded"
                        ? "Key Valid · Billing / Quota Inactive"
                        : "Invalid or Inactive Key"}
                  </p>
                  <p className="mt-0.5 opacity-90">{liveCheck.message}</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              {keyModalProvider.keyHelpUrl ? (
                <a
                  href={keyModalProvider.keyHelpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-lavender hover:underline"
                >
                  Get a {keyModalProvider.displayName} key <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : <span />}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={keyBusy || verifyBusy} onClick={() => setKeyModalSource(null)}>Cancel</Button>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={verifyBusy || keyBusy || !keyInput.trim()}
                  onClick={() => void testKey(keyModalProvider.source, keyInput)}
                >
                  {verifyBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ShieldCheck className="size-3.5" aria-hidden />}
                  {verifyBusy ? "Testing..." : "Test Key"}
                </Button>
                <Button type="submit" size="sm" disabled={keyBusy || verifyBusy || !keyInput.trim()}>
                  {keyBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <KeyRound className="size-3.5" aria-hidden />}
                  {keyBusy ? "Verifying & Saving..." : keyModalProvider.via === "workspace" ? "Verify & Update" : "Verify & Save"}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
