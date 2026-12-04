import "server-only";
import { decryptSecret, encryptSecret } from "@backend/lib/crypto";
import { isSupabaseConfigured } from "@backend/lib/env/public";
import { serverEnv } from "@backend/lib/env/server";
import { createAdminClient } from "@backend/lib/supabase/admin";
import type { ProviderKeyValidationStatus, ProviderRecord } from "@backend/server/ai/model-catalog";
import { currentUsageScope } from "@backend/server/ai/usage";

/**
 * Per-workspace provider API keys (Gemini, OpenAI, ...). Keys are stored encrypted in `public.ai_provider_keys` and only the
 * server ever reads them. A model call resolves its key as: the calling workspace's own valid key, then the server's env key.
 */

export interface WorkspaceKeyMeta {
  source: string;
  hint: string;
  updatedAt: string;
  validationStatus: ProviderKeyValidationStatus;
  validationMessage: string | null;
  validatedAt: string | null;
  latencyMs: number | null;
}

export interface KeyValidationRecord {
  status: ProviderKeyValidationStatus;
  message: string;
  validatedAt: string;
  latencyMs: number;
}

export interface ResolvedKey { key: string; via: "workspace" | "server" }

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; key: string | null; status: ProviderKeyValidationStatus }>();

export function clearProviderKeyCache(workspaceId?: string): void {
  if (!workspaceId) return cache.clear();
  for (const k of [...cache.keys()]) if (k.startsWith(`${workspaceId}:`)) cache.delete(k);
}

async function loadWorkspaceKeyEntry(
  workspaceId: string,
  source: string,
): Promise<{ key: string | null; status: ProviderKeyValidationStatus }> {
  const ck = `${workspaceId}:${source}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { key: hit.key, status: hit.status };
  let key: string | null = null;
  let status: ProviderKeyValidationStatus = "unverified";
  try {
    const admin = createAdminClient();
    let { data, error } = await admin
      .from("ai_provider_keys")
      .select("encrypted_key, validation_status")
      .eq("workspace_id", workspaceId)
      .eq("source", source)
      .maybeSingle();
    if (error?.code === "42703") {
      const legacy = await admin
        .from("ai_provider_keys")
        .select("encrypted_key")
        .eq("workspace_id", workspaceId)
        .eq("source", source)
        .maybeSingle();
      data = legacy.data as typeof data;
      error = legacy.error;
    }
    if (!error && data?.encrypted_key) {
      key = (await decryptSecret(data.encrypted_key as string, serverEnv().ENCRYPTION_KEY)).trim() || null;
      const rawSt = data.validation_status as string | undefined;
      if (rawSt === "valid" || rawSt === "invalid" || rawSt === "quota_exceeded" || rawSt === "error" || rawSt === "unverified") {
        status = rawSt;
      }
    }
  } catch {
    key = null;
  }
  cache.set(ck, { at: Date.now(), key, status });
  return { key, status };
}

/** Loads the raw stored workspace key (even if currently marked invalid) so the user can re-verify it live. */
export async function loadStoredWorkspaceKeyRaw(workspaceId: string, source: string): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const entry = await loadWorkspaceKeyEntry(workspaceId, source);
  return entry.key;
}

/** The API key a call should use for `provider`, or null when none is configured (skips workspace keys known to be invalid). */
export async function resolveProviderApiKey(provider: ProviderRecord, workspaceId?: string): Promise<ResolvedKey | null> {
  const ws = workspaceId ?? currentUsageScope()?.workspaceId;
  if (ws && isSupabaseConfigured()) {
    const own = await loadWorkspaceKeyEntry(ws, provider.source);
    if (own.key && own.status !== "invalid") return { key: own.key, via: "workspace" };
  }
  const env = process.env[provider.envKeyName]?.trim();
  return env ? { key: env, via: "server" } : null;
}

/** Whether `provider` can serve calls for the current (or given) workspace. Free providers only need the server key. */
export async function isProviderUsable(provider: ProviderRecord, workspaceId?: string): Promise<boolean> {
  if (provider.isActive === false) return false;
  return Boolean(await resolveProviderApiKey(provider, workspaceId));
}

/** Last-4 hints, timestamps and latest live validation status of the workspace's saved keys. */
export async function listWorkspaceKeyMeta(workspaceId: string): Promise<Map<string, WorkspaceKeyMeta>> {
  const out = new Map<string, WorkspaceKeyMeta>();
  try {
    const admin = createAdminClient();
    let { data, error } = await admin
      .from("ai_provider_keys")
      .select("source, key_hint, updated_at, validation_status, validation_message, validated_at, latency_ms")
      .eq("workspace_id", workspaceId);
    if (error?.code === "42703") {
      const legacy = await admin
        .from("ai_provider_keys")
        .select("source, key_hint, updated_at")
        .eq("workspace_id", workspaceId);
      data = legacy.data as typeof data;
      error = legacy.error;
    }
    if (error) return out;
    for (const r of data ?? []) {
      const rawSt = r.validation_status as string | undefined;
      const validationStatus: ProviderKeyValidationStatus =
        rawSt === "valid" || rawSt === "invalid" || rawSt === "quota_exceeded" || rawSt === "error" || rawSt === "unverified"
          ? rawSt
          : "unverified";
      out.set(r.source as string, {
        source: r.source as string,
        hint: r.key_hint as string,
        updatedAt: r.updated_at as string,
        validationStatus,
        validationMessage: (r.validation_message as string | null | undefined) ?? null,
        validatedAt: (r.validated_at as string | null | undefined) ?? null,
        latencyMs: typeof r.latency_ms === "number" ? r.latency_ms : null,
      });
    }
  } catch {
    // Table arrives with migration 20260101002700; until then no workspace keys exist.
  }
  return out;
}

export async function saveWorkspaceKey(
  workspaceId: string,
  userId: string,
  source: string,
  apiKey: string,
  validation?: KeyValidationRecord,
): Promise<WorkspaceKeyMeta> {
  const env = serverEnv();
  const encrypted = await encryptSecret(apiKey, env.ENCRYPTION_KEY, env.ENCRYPTION_KEY_VERSION);
  const hint = `…${apiKey.slice(-4)}`;
  const admin = createAdminClient();
  const baseRow = {
    workspace_id: workspaceId,
    source,
    encrypted_key: encrypted,
    key_hint: hint,
    created_by: userId,
  };
  const fullRow = validation
    ? {
        ...baseRow,
        validation_status: validation.status,
        validation_message: validation.message.slice(0, 400),
        validated_at: validation.validatedAt,
        latency_ms: Math.round(validation.latencyMs),
      }
    : baseRow;

  let { data, error } = await admin
    .from("ai_provider_keys")
    .upsert(fullRow, { onConflict: "workspace_id,source" })
    .select("source, key_hint, updated_at, validation_status, validation_message, validated_at, latency_ms")
    .single();
  if (error?.code === "42703") {
    const legacy = await admin
      .from("ai_provider_keys")
      .upsert(baseRow, { onConflict: "workspace_id,source" })
      .select("source, key_hint, updated_at")
      .single();
    data = legacy.data as typeof data;
    error = legacy.error;
  }
  if (error || !data) throw new Error("Failed to save the API key");
  clearProviderKeyCache(workspaceId);
  return {
    source,
    hint,
    updatedAt: data.updated_at as string,
    validationStatus: validation?.status ?? "unverified",
    validationMessage: validation?.message ?? null,
    validatedAt: validation?.validatedAt ?? null,
    latencyMs: validation?.latencyMs ?? null,
  };
}

/** Updates only the live validation metadata for an already-saved workspace key. */
export async function updateWorkspaceKeyValidation(
  workspaceId: string,
  source: string,
  validation: KeyValidationRecord,
): Promise<void> {
  try {
    await createAdminClient()
      .from("ai_provider_keys")
      .update({
        validation_status: validation.status,
        validation_message: validation.message.slice(0, 400),
        validated_at: validation.validatedAt,
        latency_ms: Math.round(validation.latencyMs),
      })
      .eq("workspace_id", workspaceId)
      .eq("source", source);
  } catch {
    // Non-fatal if migration 20260101002800 hasn't been pushed yet.
  }
  clearProviderKeyCache(workspaceId);
}

export async function deleteWorkspaceKey(workspaceId: string, source: string): Promise<void> {
  const { error } = await createAdminClient().from("ai_provider_keys").delete().eq("workspace_id", workspaceId).eq("source", source);
  if (error) throw new Error("Failed to remove the API key");
  clearProviderKeyCache(workspaceId);
}
