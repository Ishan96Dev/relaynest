import "server-only";
import { isSupabaseConfigured } from "@backend/lib/env/public";
import { ApiError, Errors } from "@backend/lib/http/api";
import { createAdminClient } from "@backend/lib/supabase/admin";
import { requireWrite, type AuthContext } from "@backend/server/auth/context";
import {
  MODEL_CATALOG,
  PROVIDER_CATALOG,
  type ModelDto,
  type ModelSource,
  type ModelType,
  type ProviderKeyValidationStatus,
  type ProviderRecord,
  type ProviderStatusDto,
} from "@backend/server/ai/model-catalog";
import { rateLimit } from "@backend/server/security/rate-limit";
import {
  deleteWorkspaceKey,
  isProviderUsable,
  listWorkspaceKeyMeta,
  loadStoredWorkspaceKeyRaw,
  saveWorkspaceKey,
  updateWorkspaceKeyValidation,
  type WorkspaceKeyMeta,
} from "@backend/server/services/provider-key-store";
import { validateProviderApiKey, type KeyValidationResult } from "@backend/server/services/provider-key-validator";

type Row = Record<string, unknown>;

const COLUMNS =
  "id, slug, name, provider_key, provider_name, source, source_url, api_model_id, model_type, badge, description, capabilities, params_label, context_tokens, max_output_tokens, input_modalities, output_modalities, is_free, is_open_source, is_featured, is_active, fallback_model_slug, endpoint_path, is_thinking, default_temperature, default_max_tokens, license, deployment, released_at, source_updated_at, sort_order";

const PROVIDER_COLUMNS_EXT =
  "source, display_name, chat_base_url, media_base_url, env_key_name, supports_thinking_toggle, is_active, requires_user_key, is_paid, key_help_url";
const PROVIDER_COLUMNS_LEGACY =
  "source, display_name, chat_base_url, media_base_url, env_key_name, supports_thinking_toggle, is_active";

/** Minimal runtime fields needed to execute any model from Supabase `ai_models`. */
export interface DbRunnableModel {
  slug: string;
  source: ModelSource;
  apiModelId: string;
  isThinking?: boolean;
  isActive?: boolean;
  fallbackModelSlug?: string | null;
  endpointPath?: string | null;
  maxOutputTokens?: number | null;
  defaultMaxTokens?: number;
}

export function toModelDto(r: Row, favorite: boolean): ModelDto {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    id: r.id as string,
    slug: r.slug as string,
    name: r.name as string,
    providerKey: r.provider_key as string,
    providerName: r.provider_name as string,
    source: r.source as ModelDto["source"],
    sourceUrl: r.source_url as string,
    apiModelId: r.api_model_id as string,
    modelType: r.model_type as ModelDto["modelType"],
    badge: (r.badge as string | null) ?? null,
    description: r.description as string,
    capabilities: (r.capabilities as string[]) ?? [],
    paramsLabel: (r.params_label as string | null) ?? null,
    contextTokens: n(r.context_tokens),
    maxOutputTokens: n(r.max_output_tokens),
    inputModalities: (r.input_modalities as string[]) ?? [],
    outputModalities: (r.output_modalities as string[]) ?? [],
    isFree: Boolean(r.is_free),
    isOpenSource: Boolean(r.is_open_source),
    isFeatured: Boolean(r.is_featured),
    isActive: r.is_active === undefined ? true : Boolean(r.is_active),
    fallbackModelSlug: (r.fallback_model_slug as string | null) ?? null,
    endpointPath: (r.endpoint_path as string | null) ?? null,
    isThinking: Boolean(r.is_thinking),
    defaultTemperature: Number(r.default_temperature ?? 0.5),
    defaultMaxTokens: Number(r.default_max_tokens ?? 1024),
    license: (r.license as string | null) ?? null,
    deployment: (r.deployment as string[]) ?? [],
    releasedAt: (r.released_at as string | null) ?? null,
    sourceUpdatedAt: (r.source_updated_at as string | null) ?? null,
    sortOrder: Number(r.sort_order ?? 1000),
    favorite,
  };
}

function toProviderRecord(r: Row): ProviderRecord {
  const source = r.source as ModelSource;
  const fallbackMeta = PROVIDER_CATALOG.find((p) => p.source === source);
  return {
    source,
    displayName: r.display_name as string,
    chatBaseUrl: (r.chat_base_url as string).replace(/\/+$/, ""),
    mediaBaseUrl: r.media_base_url ? (r.media_base_url as string).replace(/\/+$/, "") : null,
    envKeyName: r.env_key_name as string,
    supportsThinkingToggle: Boolean(r.supports_thinking_toggle),
    isActive: r.is_active === undefined ? true : Boolean(r.is_active),
    requiresUserKey: r.requires_user_key === undefined ? Boolean(fallbackMeta?.requiresUserKey) : Boolean(r.requires_user_key),
    isPaid: r.is_paid === undefined ? Boolean(fallbackMeta?.isPaid) : Boolean(r.is_paid),
    keyHelpUrl: r.key_help_url !== undefined ? ((r.key_help_url as string | null) ?? null) : (fallbackMeta?.keyHelpUrl ?? null),
  };
}

function toRunnable(m: ModelDto): DbRunnableModel {
  return {
    slug: m.slug,
    source: m.source,
    apiModelId: m.apiModelId,
    isThinking: m.isThinking,
    isActive: m.isActive,
    fallbackModelSlug: m.fallbackModelSlug,
    endpointPath: m.endpointPath,
    maxOutputTokens: m.maxOutputTokens,
    defaultMaxTokens: m.defaultMaxTokens,
  };
}

// ---------- 60 s in-memory cache over Supabase public.ai_providers & public.ai_models ----------
const CACHE_TTL_MS = 60_000;
let modelsCache: { at: number; rows: ModelDto[] } | null = null;
let providersCache: { at: number; map: Map<ModelSource, ProviderRecord> } | null = null;

export function clearModelRegistryCache() {
  modelsCache = null;
  providersCache = null;
}

/** Loads all provider rows from Supabase `public.ai_providers` (falls back to static demo catalog only when Supabase isn't configured). */
export async function loadProvidersFromDb(): Promise<Map<ModelSource, ProviderRecord>> {
  if (providersCache && Date.now() - providersCache.at < CACHE_TTL_MS) return providersCache.map;
  if (isSupabaseConfigured()) {
    try {
      const admin = createAdminClient();
      let { data, error } = await admin.from("ai_providers").select(PROVIDER_COLUMNS_EXT);
      if (error) {
        const legacy = await admin.from("ai_providers").select(PROVIDER_COLUMNS_LEGACY);
        data = legacy.data as typeof data;
        error = legacy.error;
      }
      if (!error && data?.length) {
        const map = new Map<ModelSource, ProviderRecord>();
        for (const r of data) map.set(r.source as ModelSource, toProviderRecord(r as Row));
        providersCache = { at: Date.now(), map };
        return map;
      }
    } catch {
      // fall through to demo fallback
    }
  }
  const fallback = new Map<ModelSource, ProviderRecord>(PROVIDER_CATALOG.map((p) => [p.source, p]));
  providersCache = { at: Date.now(), map: fallback };
  return fallback;
}

/** Returns the authoritative provider endpoint & auth key configuration from Supabase `public.ai_providers`. */
export async function getProviderConfig(source: ModelSource): Promise<ProviderRecord> {
  const map = await loadProvidersFromDb();
  const found = map.get(source);
  if (!found) throw Errors.invalid(`Unknown AI provider "${source}".`);
  return found;
}

/** Loads all model rows from Supabase `public.ai_models`, ordered by `sort_order, name`. */
export async function loadCatalogFromDb(): Promise<ModelDto[]> {
  if (modelsCache && Date.now() - modelsCache.at < CACHE_TTL_MS) return modelsCache.rows;
  if (isSupabaseConfigured()) {
    try {
      const { data, error } = await createAdminClient().from("ai_models").select(COLUMNS).order("sort_order").order("name");
      if (!error && data?.length) {
        const rows = data.map((r) => toModelDto(r as Row, false));
        modelsCache = { at: Date.now(), rows };
        return rows;
      }
    } catch {
      // fall through to demo fallback
    }
  }
  const fallback = demoModelsAll();
  modelsCache = { at: Date.now(), rows: fallback };
  return fallback;
}

/**
 * Resolves a runnable model against Supabase `public.ai_models`.
 * If the row is marked inactive (`is_active = false`) and has a `fallback_model_slug` in Supabase,
 * transparently routes to the active fallback model row in DB.
 */
export async function resolveModelFromDb(model: DbRunnableModel): Promise<{ model: DbRunnableModel; provider: ProviderRecord }> {
  const catalog = await loadCatalogFromDb();
  let row = catalog.find((m) => m.slug === model.slug) ?? catalog.find((m) => m.apiModelId === model.apiModelId);

  // Follow DB-defined fallback_model_slug if the selected model is inactive (retired/EOL).
  const visited = new Set<string>();
  while (row && row.isActive === false && row.fallbackModelSlug && !visited.has(row.slug)) {
    visited.add(row.slug);
    const next = catalog.find((m) => m.slug === row!.fallbackModelSlug);
    if (!next) break;
    row = next;
  }

  const effective: DbRunnableModel = row
    ? toRunnable(row)
    : { ...model, endpointPath: model.endpointPath ?? "/chat/completions" };
  const provider = await getProviderConfig(effective.source);
  return { model: effective, provider };
}

/** Looks up a model's DB-configured fallback model row (`fallback_model_slug`), if any. */
export async function getDbConfiguredFallback(slug: string): Promise<DbRunnableModel | null> {
  const catalog = await loadCatalogFromDb();
  const row = catalog.find((m) => m.slug === slug);
  if (!row?.fallbackModelSlug) return null;
  const target = catalog.find((m) => m.slug === row.fallbackModelSlug && m.isActive !== false);
  return target ? toRunnable(target) : null;
}

/** Returns ordered active fallback models from Supabase `public.ai_models` by `sort_order`. */
export async function getDbFallbackModels(opts: {
  source?: ModelSource;
  requireImage?: boolean;
  modelTypes?: ModelType[];
  excludeSlugs?: string[];
  limit?: number;
}): Promise<DbRunnableModel[]> {
  const [catalog, providers] = await Promise.all([loadCatalogFromDb(), loadProvidersFromDb()]);
  const excluded = new Set(opts.excludeSlugs ?? []);
  const types = new Set<ModelType>(opts.modelTypes ?? ["chat", "multimodal"]);
  const hits = catalog.filter((m) => {
    if (m.isActive === false) return false;
    if (excluded.has(m.slug)) return false;
    if (m.slug === "paligemma") return false;
    if (!types.has(m.modelType)) return false;
    if (opts.source && m.source !== opts.source) return false;
    // Never silently spill free-model calls into paid BYOK providers unless that paid provider was explicitly targeted.
    const prov = providers.get(m.source);
    if (!opts.source && prov?.isPaid) return false;
    if (opts.requireImage && !m.inputModalities.includes("Image")) return false;
    return true;
  });
  return hits.slice(0, opts.limit ?? 3).map(toRunnable);
}

/** Ordered active multimodal vision models from Supabase `public.ai_models` (excluding legacy caption-only PaliGemma). */
export async function getDbVisionModels(): Promise<DbRunnableModel[]> {
  return getDbFallbackModels({ modelTypes: ["multimodal"], requireImage: true, limit: 3 });
}

/** Ordered active image generation models from Supabase `public.ai_models` by `sort_order`. */
export async function getDbImageModels(
  excludeSlugs: string[] = [],
  opts: { requireReferenceImage?: boolean; excludeReferenceOnly?: boolean; onlyUsable?: boolean; workspaceId?: string } = {},
): Promise<DbRunnableModel[]> {
  const [catalog, providers] = await Promise.all([loadCatalogFromDb(), loadProvidersFromDb()]);
  const excluded = new Set(excludeSlugs);
  const onlyUsable = opts.onlyUsable !== false;
  const out: DbRunnableModel[] = [];

  for (const m of catalog) {
    if (m.isActive === false) continue;
    if (m.modelType !== "image_generation") continue;
    if (excluded.has(m.slug)) continue;
    if (opts.requireReferenceImage && !m.inputModalities.includes("Image")) continue;
    if (opts.excludeReferenceOnly && m.slug === "flux-1-kontext-dev") continue;
    const provider = providers.get(m.source);
    if (!provider || provider.isActive === false) continue;
    if (onlyUsable && provider.requiresUserKey && !(await isProviderUsable(provider, opts.workspaceId))) {
      continue;
    }
    out.push(toRunnable(m));
    if (out.length >= 6) break;
  }
  return out;
}

/** Highest-priority active image generation model from Supabase `public.ai_models` (for text-to-image or reference editing). */
export async function getDbDefaultImageModel(
  excludeSlug?: string,
  opts: { requireReferenceImage?: boolean; workspaceId?: string } = {},
): Promise<DbRunnableModel | null> {
  const list = await getDbImageModels(excludeSlug ? [excludeSlug] : [], {
    requireReferenceImage: opts.requireReferenceImage,
    excludeReferenceOnly: !opts.requireReferenceImage,
    workspaceId: opts.workspaceId,
  });
  return list[0] ?? null;
}

/** Highest-priority active embedding model from Supabase `public.ai_models`. */
export async function getDbEmbeddingModel(): Promise<DbRunnableModel> {
  const list = await getDbFallbackModels({ modelTypes: ["embedding"], limit: 1 });
  if (!list[0]) throw new Error("No active embedding model is configured in public.ai_models.");
  return list[0];
}

/** Highest-priority active chat model from Supabase `public.ai_models` (used for fast KB answering on rule-based bots). */
export async function getDbFastChatModel(): Promise<DbRunnableModel | null> {
  const list = await getDbFallbackModels({ modelTypes: ["chat"], limit: 1 });
  if (list[0]) return list[0];
  const any = await getDbFallbackModels({ modelTypes: ["chat", "multimodal"], limit: 1 });
  return any[0] ?? null;
}

function enrichModelAvailability(
  m: ModelDto,
  providers: Map<ModelSource, ProviderRecord>,
  wsKeys: Map<string, WorkspaceKeyMeta>,
): ModelDto {
  const prov = providers.get(m.source) ?? PROVIDER_CATALOG.find((p) => p.source === m.source);
  const requiresUserKey = Boolean(prov?.requiresUserKey);
  const isPaidProvider = Boolean(prov?.isPaid);
  const ws = wsKeys.get(m.source);
  const hasWorkspaceKey = Boolean(ws);
  const hasEnvKey = Boolean(prov?.envKeyName && process.env[prov.envKeyName]?.trim());
  const providerConfigured = hasWorkspaceKey || hasEnvKey;
  const providerKeyStatus: ProviderKeyValidationStatus = ws
    ? ws.validationStatus
    : hasEnvKey
      ? "valid"
      : "unverified";
  const providerKeyMessage = ws?.validationMessage ?? (hasEnvKey ? `Active via server environment (${prov?.envKeyName})` : null);
  const available = !requiresUserKey || (providerConfigured && providerKeyStatus !== "invalid");
  return {
    ...m,
    requiresUserKey,
    isPaidProvider,
    providerConfigured,
    providerKeyStatus,
    providerKeyMessage,
    providerKeyHelpUrl: prov?.keyHelpUrl ?? null,
    available,
  };
}

function demoModelsAll(): ModelDto[] {
  const provMap = new Map<ModelSource, ProviderRecord>(PROVIDER_CATALOG.map((p) => [p.source, p]));
  const emptyKeys = new Map<string, WorkspaceKeyMeta>();
  return MODEL_CATALOG.map((m) => enrichModelAvailability({ ...m, id: m.slug, favorite: false }, provMap, emptyKeys));
}

/** Active catalog used when Supabase is not configured (demo mode). Ids mirror slugs; nothing is persisted. */
export function demoModels(): ModelDto[] {
  return demoModelsAll().filter((m) => m.isActive !== false);
}

/** Demo provider status list when Supabase is not configured. */
export function demoProviderStatuses(): ProviderStatusDto[] {
  return PROVIDER_CATALOG.map((p) => {
    const env = Boolean(process.env[p.envKeyName]?.trim());
    return {
      source: p.source,
      displayName: p.displayName,
      envKeyName: p.envKeyName,
      isPaid: Boolean(p.isPaid),
      requiresUserKey: Boolean(p.requiresUserKey),
      keyHelpUrl: p.keyHelpUrl ?? null,
      configured: env,
      via: env ? "server" : null,
      keyHint: null,
      updatedAt: null,
      validationStatus: env ? "valid" : "unverified",
      validationMessage: env ? `Configured via server environment (${p.envKeyName})` : null,
      validatedAt: null,
      latencyMs: null,
      modelCount: MODEL_CATALOG.filter((m) => m.isActive !== false && m.source === p.source).length,
    };
  });
}

/** All active catalog models with the caller's favourites and workspace key availability from Supabase. */
export async function listModels(ctx: AuthContext): Promise<ModelDto[]> {
  const [models, favs, providers, wsKeys] = await Promise.all([
    ctx.supabase.from("ai_models").select(COLUMNS).eq("is_active", true).order("sort_order").order("name"),
    ctx.supabase.from("ai_model_favorites").select("model_id").eq("user_id", ctx.userId),
    loadProvidersFromDb(),
    listWorkspaceKeyMeta(ctx.workspaceId),
  ]);
  if (models.error) throw new Error("Failed to load the model catalog");
  const favorite = new Set((favs.data ?? []).map((f) => f.model_id as string));
  return (models.data ?? []).map((r) => enrichModelAvailability(toModelDto(r, favorite.has(r.id as string)), providers, wsKeys));
}

export async function getModelBySlug(ctx: AuthContext, slug: string): Promise<ModelDto> {
  const [{ data, error }, providers, wsKeys] = await Promise.all([
    ctx.supabase.from("ai_models").select(COLUMNS).eq("slug", slug).maybeSingle(),
    loadProvidersFromDb(),
    listWorkspaceKeyMeta(ctx.workspaceId),
  ]);
  if (error) throw new Error("Failed to load the model");
  if (!data) throw Errors.notFound("Model");
  const fav = await ctx.supabase.from("ai_model_favorites").select("model_id").eq("user_id", ctx.userId).eq("model_id", data.id).maybeSingle();
  return enrichModelAvailability(toModelDto(data, Boolean(fav.data)), providers, wsKeys);
}

/** Lists all AI providers from Supabase `ai_providers` with live validation status for this workspace. */
export async function listProviderStatuses(ctx: AuthContext): Promise<ProviderStatusDto[]> {
  const [providers, wsKeys, catalog] = await Promise.all([
    loadProvidersFromDb(),
    listWorkspaceKeyMeta(ctx.workspaceId),
    loadCatalogFromDb(),
  ]);
  const counts = new Map<string, number>();
  for (const m of catalog) {
    if (m.isActive === false) continue;
    counts.set(m.source, (counts.get(m.source) ?? 0) + 1);
  }
  return [...providers.values()]
    .filter((p) => p.isActive !== false)
    .map((p) => {
      const ws = wsKeys.get(p.source);
      const env = Boolean(process.env[p.envKeyName]?.trim());
      return {
        source: p.source,
        displayName: p.displayName,
        envKeyName: p.envKeyName,
        isPaid: Boolean(p.isPaid),
        requiresUserKey: Boolean(p.requiresUserKey),
        keyHelpUrl: p.keyHelpUrl ?? null,
        configured: Boolean(ws || env),
        via: ws ? "workspace" : env ? "server" : null,
        keyHint: ws?.hint ?? null,
        updatedAt: ws?.updatedAt ?? null,
        validationStatus: ws ? ws.validationStatus : env ? "valid" : "unverified",
        validationMessage: ws?.validationMessage ?? (env ? `Active via server environment (${p.envKeyName})` : null),
        validatedAt: ws?.validatedAt ?? null,
        latencyMs: ws?.latencyMs ?? null,
        modelCount: counts.get(p.source) ?? 0,
      };
    });
}

/**
 * Validates the supplied API key live against the upstream provider before saving it encrypted in Supabase.
 * Rejects invalid, revoked, or inactive (no billing/quota) keys so broken keys never unlock paid models.
 */
export async function saveProviderApiKey(
  ctx: AuthContext,
  source: ModelSource,
  apiKey: string,
): Promise<{ provider: ProviderStatusDto; validation: KeyValidationResult }> {
  requireWrite(ctx);
  rateLimit(`provider-key-save:${ctx.userId}`, 15, 60_000);
  const clean = apiKey.trim();
  if (clean.length < 10 || clean.length > 512) {
    throw Errors.invalid("Enter a valid API key (at least 10 characters).");
  }
  const providers = await loadProvidersFromDb();
  const prov = providers.get(source);
  if (!prov || prov.isActive === false) throw Errors.notFound("AI Provider");

  const validation = await validateProviderApiKey(prov, clean);
  if (validation.status === "invalid") {
    throw new ApiError(400, "INVALID_API_KEY", validation.message);
  }
  if (validation.status === "quota_exceeded") {
    throw new ApiError(402, "PROVIDER_QUOTA_EXCEEDED", validation.message);
  }
  if (validation.status !== "valid") {
    throw new ApiError(502, "PROVIDER_VERIFY_FAILED", validation.message);
  }

  await saveWorkspaceKey(ctx.workspaceId, ctx.userId, source, clean, {
    status: validation.status,
    message: validation.message,
    validatedAt: validation.checkedAt,
    latencyMs: validation.latencyMs,
  });
  const statuses = await listProviderStatuses(ctx);
  const found = statuses.find((s) => s.source === source);
  if (!found) throw Errors.notFound("AI Provider");
  return { provider: found, validation };
}

/**
 * Live-verifies either a candidate unsaved API key (without persisting it) OR the currently saved workspace/server key
 * (updating its `validation_status`, `validation_message`, `validated_at`, and `latency_ms` in Supabase).
 */
export async function verifyProviderApiKey(
  ctx: AuthContext,
  source: ModelSource,
  candidateKey?: string,
): Promise<{ validation: KeyValidationResult; provider: ProviderStatusDto | null; models?: ModelDto[] }> {
  rateLimit(`provider-key-verify:${ctx.userId}`, 20, 60_000);
  const providers = await loadProvidersFromDb();
  const prov = providers.get(source);
  if (!prov || prov.isActive === false) throw Errors.notFound("AI Provider");

  const rawCandidate = candidateKey?.trim();
  if (rawCandidate) {
    const validation = await validateProviderApiKey(prov, rawCandidate);
    return { validation, provider: null };
  }

  // Re-verify the stored workspace key (if any), falling back to the server env key.
  const storedWsKey = await loadStoredWorkspaceKeyRaw(ctx.workspaceId, source);
  const envKey = process.env[prov.envKeyName]?.trim() || null;
  const activeKey = storedWsKey ?? envKey;
  if (!activeKey) {
    return {
      validation: {
        valid: false,
        active: false,
        status: "unverified",
        message: `No API key is saved for ${prov.displayName} yet.`,
        latencyMs: 0,
        checkedAt: new Date().toISOString(),
      },
      provider: (await listProviderStatuses(ctx)).find((s) => s.source === source) ?? null,
    };
  }

  const validation = await validateProviderApiKey(prov, activeKey);
  if (storedWsKey) {
    await updateWorkspaceKeyValidation(ctx.workspaceId, source, {
      status: validation.status,
      message: validation.message,
      validatedAt: validation.checkedAt,
      latencyMs: validation.latencyMs,
    });
  }
  const [statuses, models] = await Promise.all([listProviderStatuses(ctx), listModels(ctx)]);
  return {
    validation,
    provider: statuses.find((s) => s.source === source) ?? null,
    models,
  };
}

/** Removes the workspace's saved provider API key from Supabase `public.ai_provider_keys`. */
export async function removeProviderApiKey(ctx: AuthContext, source: ModelSource): Promise<ProviderStatusDto> {
  requireWrite(ctx);
  const providers = await loadProvidersFromDb();
  const prov = providers.get(source);
  if (!prov) throw Errors.notFound("AI Provider");
  await deleteWorkspaceKey(ctx.workspaceId, source);
  const statuses = await listProviderStatuses(ctx);
  const found = statuses.find((s) => s.source === source);
  if (!found) throw Errors.notFound("AI Provider");
  return found;
}

export async function setFavorite(ctx: AuthContext, slug: string, on: boolean): Promise<{ slug: string; favorite: boolean }> {
  const model = await getModelBySlug(ctx, slug);
  const { error } = on
    ? await ctx.supabase.from("ai_model_favorites").upsert({ user_id: ctx.userId, model_id: model.id }, { onConflict: "user_id,model_id", ignoreDuplicates: true })
    : await ctx.supabase.from("ai_model_favorites").delete().eq("user_id", ctx.userId).eq("model_id", model.id);
  if (error) throw new Error("Failed to update favorite");
  return { slug, favorite: on };
}
