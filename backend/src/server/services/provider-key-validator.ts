import "server-only";
import type { ModelSource, ProviderRecord } from "@backend/server/ai/model-catalog";

export type KeyValidationStatus = "valid" | "invalid" | "quota_exceeded" | "error" | "unverified";

export interface KeyValidationResult {
  valid: boolean;
  active: boolean;
  status: KeyValidationStatus;
  message: string;
  latencyMs: number;
  httpStatus?: number;
  checkedAt: string;
}

const VALIDATE_TIMEOUT_MS = 10_000;

/** Fast format pre-check before touching upstream networks. */
export function precheckKeyFormat(source: ModelSource, rawKey: string): string | null {
  const key = rawKey.trim();
  if (!key) return "Paste an API key first.";
  if (/\s/.test(key)) return "API keys cannot contain spaces or line breaks.";
  if (key.length < 16 || key.length > 512) return "That key length does not look valid.";
  if (source === "openai" && !key.startsWith("sk-")) {
    return "OpenAI API keys start with \"sk-\" (copy it from platform.openai.com/api-keys).";
  }
  if (source === "google" && !key.startsWith("AIza")) {
    return "Google Gemini API keys start with \"AIza\" (copy it from aistudio.google.com/apikey).";
  }
  if (source === "nvidia" && !key.startsWith("nvapi-")) {
    return "NVIDIA Build API keys start with \"nvapi-\".";
  }
  return null;
}

async function safeJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const j = await res.json();
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractUpstreamErrorMessage(json: Record<string, unknown> | null): { code?: string; message?: string } {
  if (!json) return {};
  const err = json.error;
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    return {
      code: typeof o.code === "string" ? o.code : typeof o.status === "string" ? o.status : undefined,
      message: typeof o.message === "string" ? o.message : undefined,
    };
  }
  return {
    message: typeof json.message === "string" ? json.message : undefined,
  };
}

/**
 * Verifies a provider API key live against the provider's lightweight metadata endpoint (no paid generation cost).
 * Returns whether the key is valid & active, exact status (`valid`, `invalid`, `quota_exceeded`, `error`), message, and latency.
 */
export async function validateProviderApiKey(
  provider: ProviderRecord,
  rawKey: string,
): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const started = Date.now();
  const key = rawKey.trim();

  const formatErr = precheckKeyFormat(provider.source, key);
  if (formatErr) {
    return {
      valid: false,
      active: false,
      status: "invalid",
      message: formatErr,
      latencyMs: Math.max(1, Date.now() - started),
      checkedAt,
    };
  }

  let url: string;
  let headers: Record<string, string>;

  if (provider.source === "google") {
    const base = (provider.mediaBaseUrl || provider.chatBaseUrl).replace(/\/+$/, "");
    url = `${base}/models?pageSize=1`;
    headers = { "x-goog-api-key": key, accept: "application/json" };
  } else if (provider.source === "openai") {
    const base = provider.chatBaseUrl.replace(/\/+$/, "");
    url = `${base}/models`;
    headers = { authorization: `Bearer ${key}`, accept: "application/json" };
  } else if (provider.source === "vercel") {
    const base = provider.chatBaseUrl.replace(/\/+$/, "");
    url = `${base}/credits`;
    headers = { authorization: `Bearer ${key}`, accept: "application/json" };
  } else {
    const base = provider.chatBaseUrl.replace(/\/+$/, "");
    url = `${base}/models`;
    headers = { authorization: `Bearer ${key}`, accept: "application/json" };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return {
      valid: false,
      active: false,
      status: "error",
      message: timeout
        ? `${provider.displayName} took too long to respond. Try verifying again in a moment.`
        : `Could not reach ${provider.displayName} to verify the key.`,
      latencyMs: Math.max(1, Date.now() - started),
      checkedAt,
    };
  }

  const latencyMs = Math.max(1, Date.now() - started);
  const json = await safeJson(res);
  const upstream = extractUpstreamErrorMessage(json);
  const lowerMsg = (upstream.message ?? "").toLowerCase();
  const lowerCode = (upstream.code ?? "").toLowerCase();

  if (res.ok) {
    return {
      valid: true,
      active: true,
      status: "valid",
      message: `Active · ${provider.displayName} API key verified.`,
      latencyMs,
      httpStatus: res.status,
      checkedAt,
    };
  }

  if (
    res.status === 402 ||
    lowerCode.includes("insufficient_quota") ||
    lowerMsg.includes("insufficient_quota") ||
    lowerMsg.includes("exceeded your current quota") ||
    lowerMsg.includes("billing")
  ) {
    return {
      valid: true,
      active: false,
      status: "quota_exceeded",
      message: `${provider.displayName} recognized this key, but the account has no active billing/quota credits.`,
      latencyMs,
      httpStatus: res.status,
      checkedAt,
    };
  }

  if (res.status === 429) {
    return {
      valid: true,
      active: false,
      status: "quota_exceeded",
      message: `${provider.displayName} key is valid, but currently rate-limited or out of quota.`,
      latencyMs,
      httpStatus: res.status,
      checkedAt,
    };
  }

  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const detail =
      lowerMsg.includes("api key not valid") || lowerCode.includes("invalid_api_key") || res.status === 401
        ? `Invalid, expired, or revoked ${provider.displayName} API key.`
        : res.status === 403
          ? `${provider.displayName} rejected this key (disabled or missing API permissions).`
          : `Invalid ${provider.displayName} API key.`;
    return {
      valid: false,
      active: false,
      status: "invalid",
      message: detail,
      latencyMs,
      httpStatus: res.status,
      checkedAt,
    };
  }

  return {
    valid: false,
    active: false,
    status: "error",
    message: `${provider.displayName} returned HTTP ${res.status} while checking the key. Try again shortly.`,
    latencyMs,
    httpStatus: res.status,
    checkedAt,
  };
}
