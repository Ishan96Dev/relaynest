import "server-only";
import { ApiError, Errors } from "@backend/lib/http/api";
import { getCloudflareAi, runInCloudflareWaitUntil } from "@backend/server/cloudflare/bindings";
import { logEvent } from "@backend/server/logger";
import { rateLimit } from "@backend/server/security/rate-limit";
import {
  getDbConfiguredFallback,
  getDbFallbackModels,
  getDbFastChatModel,
  getDbImageModels,
  getDbVisionModels,
  resolveModelFromDb,
  type DbRunnableModel,
} from "@backend/server/services/ai-models";
import { assertPaidSpendAllowed } from "@backend/server/services/ai-budget";
import { resolveProviderApiKey } from "@backend/server/services/provider-key-store";
import { aspectDimensions, buildDesignPrompt, openAiSize, type DesignAspect } from "./design-prompts";
import {
  computeReasoningBudget,
  DEEP_THINKING_MIN_TOKENS,
  PLAYGROUND_MAX_TOKENS_CAP,
  supportsReasoningBudget,
  type ModelSource,
  type ProviderRecord,
} from "./model-catalog";
import { recordUsage, type UsageKind } from "./usage";

export { rateLimit };

/** The fields of a catalog model that decide where and how a request is sent (hydrated from Supabase `ai_models`). */
export type RunnableModel = DbRunnableModel;

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd?: number;
}

/** Fast interactive timeout: prevents hanging requests on free queues and stays within Cloudflare Workers limits. */
const TIMEOUT_MS = 25_000;
/** Deep-thinking initial stream connect timeout before falling back to a faster healthy model. */
const THINKING_CONNECT_TIMEOUT_MS = 35_000;
/** Overall deep-thinking budget (fits comfortably inside the 120s API route maxDuration). */
const THINKING_TIMEOUT_MS = 105_000;
/** Maximum silent gap between SSE chunks before treating an upstream stream as stalled. */
const STREAM_CHUNK_IDLE_MS = 45_000;
/** Image generation normally finishes in 2.5–6 s, though NVIDIA's free tier occasionally stalls a socket and succeeds immediately on retry. */
const IMAGE_ATTEMPT_MS = 12_000;
const IMAGE_ATTEMPTS = 3;
const IMAGE_DEFAULT_BUDGET_MS = 45_000;

/** Strips complete `<think>...</think>` blocks and any unclosed trailing `<think>...` block from a model reply. */
export function stripThinkTags(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/i, "")
    .trim();
}

/**
 * Chunk-boundary-safe streaming parser that splits inline `<think>...</think>` blocks from final answer content.
 * Prevents split tags across SSE tokens (e.g. `"<th"` + `"ink>"` or `"</"` + `"think>"`) from leaking or locking the stream.
 */
export class ThinkStreamParser {
  private inside = false;
  private carry = "";

  push(chunk: string): { thinking: string; answer: string } {
    if (!chunk) return { thinking: "", answer: "" };
    let data = this.carry + chunk;
    this.carry = "";
    let thinking = "";
    let answer = "";

    while (data.length > 0) {
      if (this.inside) {
        const lower = data.toLowerCase();
        const end = lower.indexOf("</think>");
        if (end !== -1) {
          thinking += data.slice(0, end);
          data = data.slice(end + 8);
          this.inside = false;
          continue;
        }
        const hold = partialSuffixLength(lower, "</think>");
        thinking += data.slice(0, data.length - hold);
        this.carry = data.slice(data.length - hold);
        break;
      } else {
        const lower = data.toLowerCase();
        const start = lower.indexOf("<think>");
        if (start !== -1) {
          answer += data.slice(0, start);
          data = data.slice(start + 7);
          this.inside = true;
          continue;
        }
        const hold = partialSuffixLength(lower, "<think>");
        answer += data.slice(0, data.length - hold);
        this.carry = data.slice(data.length - hold);
        break;
      }
    }

    return { thinking, answer };
  }

  flush(): { thinking: string; answer: string } {
    if (!this.carry) return { thinking: "", answer: "" };
    const rest = this.carry;
    this.carry = "";
    return this.inside ? { thinking: rest, answer: "" } : { thinking: "", answer: rest };
  }
}

function partialSuffixLength(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let len = max; len >= 1; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!external) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([external, timeoutSignal]);
  }
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  if (external.aborted) {
    ac.abort(external.reason);
    return ac.signal;
  }
  external.addEventListener("abort", onAbort, { once: true });
  timeoutSignal.addEventListener("abort", onAbort, { once: true });
  return ac.signal;
}

/** Removes optional provider-specific thinking knobs if an upstream endpoint rejects them with 400/422. */
function stripOptionalThinkingParams(body: Record<string, unknown>): Record<string, unknown> | null {
  if (!("reasoning_budget" in body) && !("chat_template_kwargs" in body)) return null;
  const cleaned: Record<string, unknown> = { ...body };
  delete cleaned.reasoning_budget;
  delete cleaned.chat_template_kwargs;
  return cleaned;
}

/** Detects image MIME type and extension from raw base64 magic bytes. */
export function sniffImageMime(base64: string): { mime: string; ext: string } {
  if (base64.startsWith("iVBOR")) return { mime: "image/png", ext: "png" };
  if (base64.startsWith("UklGR")) return { mime: "image/webp", ext: "webp" };
  return { mime: "image/jpeg", ext: "jpg" };
}

/** Decodes a base64 string into a Uint8Array safely on both Cloudflare Workers and Node.js. */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Resolves the provider's API key (workspace DB key first, then server env) and strictly enforces workspace paid spend caps. */
async function requireProviderKey(
  provider: ProviderRecord,
  model?: Pick<RunnableModel, "slug" | "apiModelId">,
): Promise<string> {
  if (provider.isPaid) {
    await assertPaidSpendAllowed(provider, { modelSlug: model?.slug, modelName: model?.apiModelId });
  }
  const resolved = await resolveProviderApiKey(provider);
  if (!resolved?.key) {
    throw new ApiError(
      503,
      "PROVIDER_NOT_CONFIGURED",
      provider.requiresUserKey
        ? `${provider.displayName} requires your API key. Add it in Model Catalog -> Paid Provider API Keys.`
        : `This model needs ${provider.envKeyName} on the server. Add it to .env and restart.`,
    );
  }
  return resolved.key;
}

async function auth(
  provider: ProviderRecord,
  accept = "application/json",
  model?: Pick<RunnableModel, "slug" | "apiModelId">,
) {
  const key = await requireProviderKey(provider, model);
  return { authorization: `Bearer ${key}`, "content-type": "application/json", accept };
}

function mapHttpError(status: number): ApiError {
  if (status === 401 || status === 403) return new ApiError(502, "PROVIDER_AUTH", "The model provider rejected the server's API key.");
  if (status === 402) return new ApiError(502, "PROVIDER_CREDITS", "The model provider account is out of credits.");
  if (status === 410) return new ApiError(502, "PROVIDER_MODEL_EOL", "This model has been retired by the provider. Pick an active model from the catalog.");
  if (status === 404) return new ApiError(502, "PROVIDER_MODEL", "The provider does not offer this model right now.");
  if (status === 529 || status === 503) return new ApiError(503, "PROVIDER_BUSY", "This model is overloaded at the provider right now. Try again in a moment or pick another model.");
  if (status === 429) return new ApiError(429, "PROVIDER_RATE_LIMIT", "The model provider is rate limiting requests. Try again shortly.");
  if (status === 400 || status === 422) return Errors.invalid("The model provider rejected this request. Check the prompt and settings.");
  return Errors.upstream("The model provider returned an error.");
}

function isFallbackableError(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    (e.code === "PROVIDER_TIMEOUT" ||
      e.code === "PROVIDER_BUSY" ||
      e.code === "PROVIDER_MODEL" ||
      e.code === "PROVIDER_MODEL_EOL" ||
      e.code === "PROVIDER_RATE_LIMIT" ||
      e.code === "UPSTREAM_ERROR")
  );
}

/** Retries only when an attempt stalls or the connection drops. Safe for idempotent calls such as image generation. */
async function postWithRetry(url: string, provider: ProviderRecord, body: unknown, attempts: number, attemptMs: number): Promise<Record<string, unknown>> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await post(url, provider, body, attemptMs);
    } catch (e) {
      last = e;
      const retryable = e instanceof ApiError && (e.code === "PROVIDER_TIMEOUT" || e.code === "PROVIDER_BUSY" || e.code === "UPSTREAM_ERROR");
      if (!retryable) throw e;
    }
  }
  throw last;
}

async function post(
  url: string,
  provider: ProviderRecord,
  body: unknown,
  timeoutMs = TIMEOUT_MS,
  signal?: AbortSignal,
  model?: Pick<RunnableModel, "slug" | "apiModelId">,
): Promise<Record<string, unknown>> {
  const sendOnce = async (payload: unknown): Promise<Response> => {
    try {
      return await fetch(url, {
        method: "POST",
        headers: await auth(provider, "application/json", model),
        body: JSON.stringify(payload),
        signal: combineSignals(timeoutMs, signal),
      });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (signal?.aborted) throw e;
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      if (timeout) throw new ApiError(502, "PROVIDER_TIMEOUT", "This model did not answer in time. Try again or choose a faster active model.");
      throw Errors.upstream("Could not reach the model provider.");
    }
  };

  let res = await sendOnce(body);
  if ((res.status === 400 || res.status === 422) && body && typeof body === "object" && !Array.isArray(body)) {
    const stripped = stripOptionalThinkingParams(body as Record<string, unknown>);
    if (stripped) {
      logEvent("llm", "warn", `Provider returned HTTP ${res.status} with optional thinking params; retrying with clean payload`);
      res = await sendOnce(stripped);
    }
  }
  if (!res.ok) throw mapHttpError(res.status);
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json) throw Errors.upstream("The model provider returned an unreadable response.");
  return json;
}

const usageOf = (u: unknown): Usage => {
  const o = (u ?? {}) as Record<string, number | undefined>;
  const prompt = o.prompt_tokens ?? o.input_tokens ?? 0;
  const completion = o.completion_tokens ?? o.output_tokens ?? 0;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: o.total_tokens ?? prompt + completion, ...(typeof o.cost === "number" ? { costUsd: o.cost } : {}) };
};

/** Meters one successful call without blocking the caller's response latency (kept alive via Cloudflare waitUntil when available). */
function meterNonBlocking(model: RunnableModel, kind: UsageKind, usage: Usage, startedAt: number, json?: Record<string, unknown>) {
  const p = recordUsage({
    slug: model.slug, source: model.source, apiModelId: model.apiModelId, kind,
    promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.totalTokens,
    reportedCostUsd: usage.costUsd, latencyMs: Date.now() - startedAt, requestId: typeof json?.id === "string" ? json.id : undefined,
  }).catch(() => undefined);
  runInCloudflareWaitUntil(p);
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  /** Enable extended hidden reasoning on thinking models. Defaults to false for fast sub-second responses. */
  thinking?: boolean;
  /** Override request timeout in ms (e.g. shorter on Telegram webhooks). */
  timeoutMs?: number;
  /** Fall back to another active DB model from the same provider on timeout, overload, or EOL. */
  allowFallback?: boolean;
  /** External abort signal (e.g. HTTP request cancellation or user clicking "Skip thinking"). */
  signal?: AbortSignal;
}

function hasImagePart(messages: ChatMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));
}

function effectiveMaxTokensFor(model: RunnableModel, requested: number | undefined, deepThink: boolean): number {
  const cap = model.maxOutputTokens && model.maxOutputTokens > 0
    ? Math.min(model.maxOutputTokens, PLAYGROUND_MAX_TOKENS_CAP)
    : PLAYGROUND_MAX_TOKENS_CAP;
  const base = requested ?? model.defaultMaxTokens ?? 2048;
  if (deepThink) {
    return Math.min(cap, Math.max(base, DEEP_THINKING_MIN_TOKENS));
  }
  return Math.min(cap, Math.max(16, base));
}

function buildChatRequest(model: RunnableModel, provider: ProviderRecord, messages: ChatMessage[], opts: ChatOptions, stream: boolean) {
  const deepThink = Boolean(opts.thinking && model.isThinking);
  const maxTokens = effectiveMaxTokensFor(model, opts.maxTokens, deepThink);
  // OpenAI GPT-5.x, GPT-6.x, and o-series models use `max_completion_tokens` on /v1/chat/completions.
  const usesMaxCompletionTokens = model.source === "openai" && /^(o[134]|gpt-[56])/i.test(model.apiModelId);
  const body: Record<string, unknown> = {
    model: model.apiModelId,
    messages,
    ...(usesMaxCompletionTokens
      ? { max_completion_tokens: maxTokens }
      : { temperature: opts.temperature ?? 0.5, max_tokens: maxTokens }),
    stream,
  };
  if (stream) {
    body.stream_options = { include_usage: true };
  }
  // Providers flagged with `supports_thinking_toggle` accept chat_template_kwargs.enable_thinking.
  if (provider.supportsThinkingToggle) {
    if (!deepThink) {
      body.chat_template_kwargs = { enable_thinking: false };
    } else {
      body.chat_template_kwargs = { enable_thinking: true };
      // Nemotron models natively support `reasoning_budget`, making Deep Thinking much faster
      // while preserving ~75% of the token budget for a richly detailed final response.
      if (supportsReasoningBudget(model)) {
        body.reasoning_budget = computeReasoningBudget(maxTokens);
      }
    }
  }
  const path = model.endpointPath || "/chat/completions";
  // Google Gemini uses `/v1beta/openai/chat/completions` for OpenAI-compatible chat, vision & OCR.
  const base =
    model.source === "google" && path === "/chat/completions" && !provider.chatBaseUrl.endsWith("/openai")
      ? `${provider.chatBaseUrl}/openai`
      : provider.chatBaseUrl;
  const url = `${base}${path}`;
  return {
    url,
    body,
    deepThink,
    maxTokens,
    connectTimeoutMs: opts.timeoutMs ?? (deepThink ? THINKING_CONNECT_TIMEOUT_MS : TIMEOUT_MS),
    totalTimeoutMs: opts.timeoutMs ?? (deepThink ? THINKING_TIMEOUT_MS : TIMEOUT_MS),
  };
}

/** Builds a fast-mode synthesis prompt when a thinking model exhausted tokens during reasoning. */
function buildSynthesisMessages(messages: ChatMessage[], reasoning: string): ChatMessage[] {
  const trimmedReasoning = reasoning.trim().slice(-3200);
  const synthNote =
    "You have already completed your internal reasoning below. Do NOT think again or repeat scratchpad notes. " +
    "Immediately write the complete, clear, richly detailed final response to the user using Markdown headings, lists, tables, or code blocks where helpful.\n\n" +
    `Reasoning notes:\n${trimmedReasoning}`;
  const out: ChatMessage[] = messages.map((m) => ({ ...m }));
  if (out[0]?.role === "system" && typeof out[0].content === "string") {
    out[0] = { role: "system", content: `${out[0].content}\n\n${synthNote}` };
  } else {
    out.unshift({ role: "system", content: synthNote });
  }
  return out;
}

async function chatOnce(
  model: RunnableModel,
  provider: ProviderRecord,
  messages: ChatMessage[],
  opts: ChatOptions,
): Promise<{ text: string; thinking?: string; usage: Usage; modelUsed: string; modelSlug: string; source: ModelSource }> {
  const startedAt = Date.now();
  const { url, body, totalTimeoutMs } = buildChatRequest(model, provider, messages, opts, false);
  const json = await post(url, provider, body, totalTimeoutMs, opts.signal, model);
  const choice = (json.choices as { message?: { content?: unknown } }[] | undefined)?.[0];
  const message = choice?.message as { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } | undefined;
  const content = message?.content;
  const rawText = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("") : "";
  const reasoning = typeof message?.reasoning_content === "string"
    ? message.reasoning_content
    : typeof message?.reasoning === "string"
      ? message.reasoning
      : "";
  let text = stripThinkTags(rawText);
  let usage = usageOf(json.usage);

  if (!text && reasoning.trim() && !opts.signal?.aborted) {
    // Recover seamlessly instead of failing: synthesize the final answer in fast mode from the completed reasoning.
    logEvent("llm", "warn", `${model.apiModelId} exhausted tokens during thinking; running fast synthesis pass`);
    const synthReq = buildChatRequest(
      model,
      provider,
      buildSynthesisMessages(messages, reasoning),
      { ...opts, thinking: false, maxTokens: Math.min(Math.max(opts.maxTokens ?? 4096, 4096), 8192) },
      false,
    );
    const synthJson = await post(synthReq.url, provider, synthReq.body, TIMEOUT_MS, opts.signal, model);
    const synthMsg = (synthJson.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message;
    const synthContent = synthMsg?.content;
    const synthRaw = typeof synthContent === "string" ? synthContent : "";
    text = stripThinkTags(synthRaw);
    const sUsage = usageOf(synthJson.usage);
    usage = {
      promptTokens: usage.promptTokens + sUsage.promptTokens,
      completionTokens: usage.completionTokens + sUsage.completionTokens,
      totalTokens: usage.totalTokens + sUsage.totalTokens,
    };
  }

  if (!text) {
    if (reasoning) {
      throw Errors.invalid("The model ran out of tokens while thinking. Try increasing Max tokens or click Skip thinking for an instant reply.");
    }
    throw Errors.upstream("The model returned an empty answer. Try again.");
  }
  meterNonBlocking(model, hasImagePart(messages) ? "vision" : "chat", usage, startedAt, json);
  return {
    text,
    ...(reasoning.trim() ? { thinking: reasoning.trim() } : {}),
    usage,
    modelUsed: model.apiModelId,
    modelSlug: model.slug,
    source: model.source,
  };
}

/** OpenAI-compatible chat completion driven by Supabase `ai_providers` + `ai_models`, with fast mode and DB fallback. */
export async function chat(
  model: RunnableModel,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<{ text: string; thinking?: string; usage: Usage; modelUsed?: string; modelSlug?: string; source?: ModelSource; usedFallback?: boolean }> {
  const resolved = await resolveModelFromDb(model);
  const allowFallback = opts.allowFallback ?? resolved.provider.supportsThinkingToggle;
  try {
    return await chatOnce(resolved.model, resolved.provider, messages, opts);
  } catch (err) {
    if (err instanceof ApiError && err.code === "PAID_SPEND_LIMIT_REACHED") throw err;
    if (opts.signal?.aborted || !allowFallback || !isFallbackableError(err)) throw err;
    const fallbacks = await getDbFallbackModels({
      source: resolved.model.source,
      requireImage: hasImagePart(messages),
      excludeSlugs: [resolved.model.slug],
      limit: 3,
    });
    let lastErr: unknown = err;
    for (const fb of fallbacks) {
      try {
        const fbResolved = await resolveModelFromDb(fb);
        logEvent("llm", "warn", `Falling back from ${resolved.model.apiModelId} to ${fbResolved.model.apiModelId}: ${err instanceof Error ? err.message : "upstream error"}`);
        const fbRes = await chatOnce(fbResolved.model, fbResolved.provider, messages, { ...opts, thinking: false, timeoutMs: Math.min(opts.timeoutMs ?? 18_000, 18_000) });
        return { ...fbRes, usedFallback: true };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  }
}

export type StreamEvent =
  | { type: "thinking"; text: string }
  | { type: "delta"; text: string }
  | { type: "done"; text: string; thinking?: string; thinkingMs?: number; usage: Usage; modelUsed: string };

interface OpenedStream {
  res: Response;
  effectiveModel: RunnableModel;
  effectiveProvider: ProviderRecord;
  controller: AbortController;
  totalTimeoutMs: number;
  cleanup: () => void;
}

async function openStream(
  model: RunnableModel,
  provider: ProviderRecord,
  messages: ChatMessage[],
  opts: ChatOptions,
): Promise<OpenedStream> {
  const { url, body, connectTimeoutMs, totalTimeoutMs } = buildChatRequest(model, provider, messages, opts, true);

  const attempt = async (payload: Record<string, unknown>): Promise<OpenedStream> => {
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort(opts.signal?.reason);
    if (opts.signal) {
      if (opts.signal.aborted) {
        controller.abort(opts.signal.reason);
      } else {
        opts.signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }
    const connectTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("CONNECT_TIMEOUT"));
    }, connectTimeoutMs);

    const cleanup = () => {
      clearTimeout(connectTimer);
      opts.signal?.removeEventListener("abort", onExternalAbort);
    };

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: await auth(provider, "text/event-stream", model),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (e) {
      cleanup();
      if (e instanceof ApiError) throw e;
      if (opts.signal?.aborted) throw e;
      if (timedOut || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))) {
        throw new ApiError(502, "PROVIDER_TIMEOUT", "This model did not answer in time. Try again or pick a faster active model.");
      }
      throw Errors.upstream("Could not reach the model provider.");
    }
    clearTimeout(connectTimer);
    if (!res.ok) {
      cleanup();
      throw mapHttpError(res.status);
    }
    if (!res.body) {
      cleanup();
      throw Errors.upstream("The model provider returned an empty stream.");
    }
    return { res, effectiveModel: model, effectiveProvider: provider, controller, totalTimeoutMs, cleanup };
  };

  try {
    return await attempt(body);
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      const stripped = stripOptionalThinkingParams(body);
      if (stripped) {
        logEvent("llm", "warn", `Stream returned HTTP 400 for ${model.apiModelId} with optional thinking params; retrying cleanly`);
        return await attempt(stripped);
      }
    }
    throw err;
  }
}

async function* readSseStream(
  opened: OpenedStream,
  externalSignal?: AbortSignal,
): AsyncGenerator<
  | { type: "thinking"; text: string }
  | { type: "delta"; text: string }
  | { type: "end"; answer: string; thinking: string; sawReasoningOnly: boolean; usage: Usage; thinkingMs?: number }
> {
  const reader = opened.res.body!.getReader();
  const decoder = new TextDecoder();
  const parser = new ThinkStreamParser();
  let buffer = "";
  let fullAnswer = "";
  let fullThinking = "";
  let usage: Usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let sawReasoningOnly = false;
  let thinkingStartedAt: number | null = null;
  let thinkingEndedAt: number | null = null;
  let timedOut = false;

  const totalTimer = setTimeout(() => {
    timedOut = true;
    opened.controller.abort(new Error("TOTAL_TIMEOUT"));
  }, opened.totalTimeoutMs);

  let idleTimer = setTimeout(() => {
    timedOut = true;
    opened.controller.abort(new Error("IDLE_TIMEOUT"));
  }, STREAM_CHUNK_IDLE_MS);

  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      opened.controller.abort(new Error("IDLE_TIMEOUT"));
    }, STREAM_CHUNK_IDLE_MS);
  };

  try {
    while (true) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch (e) {
        if (externalSignal?.aborted) throw e;
        if (timedOut) {
          throw new ApiError(502, "PROVIDER_TIMEOUT", "The model took too long to finish responding. Try again or use Skip thinking.");
        }
        throw Errors.upstream("The connection to the model provider was interrupted.");
      }
      if (step.done) break;
      resetIdle();
      buffer += decoder.decode(step.value, { stream: true });
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf("\n");
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let json: Record<string, unknown>;
        try { json = JSON.parse(payload) as Record<string, unknown>; } catch { continue; }
        if (json.usage) usage = usageOf(json.usage);
        const delta = (json.choices as { delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }[] | undefined)?.[0]?.delta;
        if (!delta) continue;

        const rChunk = typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : "";
        if (rChunk) {
          sawReasoningOnly = true;
          if (thinkingStartedAt === null) thinkingStartedAt = Date.now();
          fullThinking += rChunk;
          yield { type: "thinking", text: rChunk };
        }

        const piece = typeof delta.content === "string" ? delta.content : "";
        if (!piece) continue;
        const split = parser.push(piece);
        if (split.thinking) {
          sawReasoningOnly = true;
          if (thinkingStartedAt === null) thinkingStartedAt = Date.now();
          fullThinking += split.thinking;
          yield { type: "thinking", text: split.thinking };
        }
        if (split.answer) {
          if (thinkingStartedAt !== null && thinkingEndedAt === null) thinkingEndedAt = Date.now();
          fullAnswer += split.answer;
          yield { type: "delta", text: split.answer };
        }
      }
    }
    const tail = parser.flush();
    if (tail.thinking) {
      sawReasoningOnly = true;
      fullThinking += tail.thinking;
      yield { type: "thinking", text: tail.thinking };
    }
    if (tail.answer) {
      if (thinkingStartedAt !== null && thinkingEndedAt === null) thinkingEndedAt = Date.now();
      fullAnswer += tail.answer;
      yield { type: "delta", text: tail.answer };
    }
  } finally {
    clearTimeout(totalTimer);
    clearTimeout(idleTimer);
    opened.cleanup();
    try { reader.releaseLock(); } catch { /* ignore */ }
  }

  const thinkingMs = thinkingStartedAt !== null
    ? Math.max(100, (thinkingEndedAt ?? Date.now()) - thinkingStartedAt)
    : undefined;
  yield { type: "end", answer: fullAnswer, thinking: fullThinking, sawReasoningOnly, usage, thinkingMs };
}

/**
 * Streams chat completion tokens incrementally over SSE (`thinking`, `delta`, `done`) with
 * dynamic token budgeting, multi-model fallback, and automatic synthesis recovery if thinking exhausts tokens.
 */
export async function* chatStream(model: RunnableModel, messages: ChatMessage[], opts: ChatOptions = {}): AsyncGenerator<StreamEvent> {
  const startedAt = Date.now();
  const resolved = await resolveModelFromDb(model);
  const allowFallback = opts.allowFallback ?? resolved.provider.supportsThinkingToggle;

  const openWithFallback = async (
    targetModel: RunnableModel,
    targetProvider: ProviderRecord,
    reqOpts: ChatOptions,
  ): Promise<OpenedStream> => {
    try {
      return await openStream(targetModel, targetProvider, messages, reqOpts);
    } catch (err) {
      if (reqOpts.signal?.aborted || !allowFallback || !isFallbackableError(err)) throw err;
      const fallbacks = await getDbFallbackModels({
        source: targetModel.source,
        requireImage: hasImagePart(messages),
        excludeSlugs: [targetModel.slug],
        limit: 3,
      });
      let lastErr: unknown = err;
      for (const fb of fallbacks) {
        if (reqOpts.signal?.aborted) throw err;
        try {
          const fbResolved = await resolveModelFromDb(fb);
          const preserveThink = Boolean(reqOpts.thinking && fbResolved.model.isThinking && supportsReasoningBudget(fbResolved.model));
          logEvent("llm", "warn", `Stream falling back from ${targetModel.apiModelId} to ${fbResolved.model.apiModelId}`);
          return await openStream(fbResolved.model, fbResolved.provider, messages, {
            ...reqOpts,
            thinking: preserveThink,
            timeoutMs: preserveThink ? THINKING_CONNECT_TIMEOUT_MS : 20_000,
          });
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr;
    }
  };

  let opened = await openWithFallback(resolved.model, resolved.provider, opts);
  let emittedAnswer = false;
  let finalAnswer = "";
  let finalThinking = "";
  let finalThinkingMs: number | undefined;
  let sawReasoningOnly = false;
  let usage: Usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  try {
    for await (const ev of readSseStream(opened, opts.signal)) {
      if (ev.type === "thinking") {
        yield ev;
      } else if (ev.type === "delta") {
        emittedAnswer = true;
        yield ev;
      } else {
        finalAnswer = ev.answer;
        finalThinking = ev.thinking;
        finalThinkingMs = ev.thinkingMs;
        sawReasoningOnly = ev.sawReasoningOnly;
        usage = ev.usage;
      }
    }
  } catch (streamErr) {
    // If the stream stalled or broke before emitting any answer text, transparently retry on a fast healthy fallback.
    if (!emittedAnswer && !opts.signal?.aborted && allowFallback && isFallbackableError(streamErr)) {
      const fallbacks = await getDbFallbackModels({
        source: opened.effectiveModel.source,
        requireImage: hasImagePart(messages),
        excludeSlugs: [resolved.model.slug, opened.effectiveModel.slug],
        limit: 2,
      });
      let recovered = false;
      for (const fb of fallbacks) {
        if (opts.signal?.aborted) break;
        try {
          const fbResolved = await resolveModelFromDb(fb);
          logEvent("llm", "warn", `Mid-stream fallback from ${opened.effectiveModel.apiModelId} to ${fbResolved.model.apiModelId}`);
          opened = await openStream(fbResolved.model, fbResolved.provider, messages, {
            ...opts,
            thinking: false,
            timeoutMs: 22_000,
          });
          for await (const ev of readSseStream(opened, opts.signal)) {
            if (ev.type === "delta") {
              emittedAnswer = true;
              yield ev;
            } else if (ev.type === "end") {
              finalAnswer = ev.answer;
              usage = ev.usage;
            }
          }
          recovered = Boolean(stripThinkTags(finalAnswer));
          if (recovered) break;
        } catch {
          // continue trying next fallback
        }
      }
      if (!recovered) throw streamErr;
    } else {
      throw streamErr;
    }
  }

  let clean = stripThinkTags(finalAnswer);

  // Zero-error recovery: if the model exhausted max_tokens while thinking and emitted 0 answer tokens,
  // immediately synthesize the detailed final response in fast mode using the reasoning trace.
  if (!clean && (finalThinking.trim() || sawReasoningOnly) && !opts.signal?.aborted) {
    logEvent("llm", "warn", `${opened.effectiveModel.apiModelId} produced reasoning without final content; running streaming synthesis pass`);
    const synthMessages = buildSynthesisMessages(messages, finalThinking || "Provide a clear, detailed direct answer.");
    const synthOpened = await openStream(opened.effectiveModel, opened.effectiveProvider, synthMessages, {
      ...opts,
      thinking: false,
      maxTokens: Math.min(Math.max(opts.maxTokens ?? 4096, 4096), 8192),
      timeoutMs: 25_000,
    });
    let synthText = "";
    for await (const ev of readSseStream(synthOpened, opts.signal)) {
      if (ev.type === "delta") {
        synthText += ev.text;
        yield ev;
      } else if (ev.type === "end") {
        usage = {
          promptTokens: usage.promptTokens + ev.usage.promptTokens,
          completionTokens: usage.completionTokens + ev.usage.completionTokens,
          totalTokens: usage.totalTokens + ev.usage.totalTokens,
        };
      }
    }
    clean = stripThinkTags(synthText);
  }

  if (!clean) {
    if (sawReasoningOnly) {
      throw Errors.invalid("The model ran out of tokens while thinking. Raise Max tokens or click Skip thinking for an instant answer.");
    }
    throw Errors.upstream("The model returned an empty answer. Try again.");
  }

  meterNonBlocking(opened.effectiveModel, hasImagePart(messages) ? "vision" : "chat", usage, startedAt);
  yield {
    type: "done",
    text: clean,
    ...(finalThinking.trim() ? { thinking: finalThinking.trim() } : {}),
    ...(finalThinkingMs ? { thinkingMs: finalThinkingMs } : {}),
    usage,
    modelUsed: opened.effectiveModel.apiModelId,
  };
}

/** Dense embeddings driven by Supabase `ai_providers` + `ai_models`. */
export async function embed(model: RunnableModel, input: string, inputType: "query" | "passage"): Promise<{ vector: number[]; usage: Usage }> {
  const startedAt = Date.now();
  const { model: m, provider } = await resolveModelFromDb(model);
  const path = m.endpointPath || "/embeddings";
  const json = await post(`${provider.chatBaseUrl}${path}`, provider, {
    model: m.apiModelId,
    input,
    encoding_format: "float",
    ...(m.source === "nvidia" ? { input_type: inputType, truncate: "END" } : {}),
  });
  const vector = (json.data as { embedding?: number[] }[] | undefined)?.[0]?.embedding;
  if (!vector?.length) throw Errors.upstream("The model returned no embedding.");
  const usage = usageOf(json.usage);
  meterNonBlocking(m, "embedding", usage, startedAt, json);
  return { vector, usage };
}

/** Embeds several texts in one request. The result keeps the order of `inputs`. */
export async function embedMany(model: RunnableModel, inputs: string[], inputType: "query" | "passage"): Promise<{ vectors: number[][]; usage: Usage }> {
  const startedAt = Date.now();
  const { model: m, provider } = await resolveModelFromDb(model);
  const path = m.endpointPath || "/embeddings";
  const json = await post(`${provider.chatBaseUrl}${path}`, provider, {
    model: m.apiModelId,
    input: inputs,
    encoding_format: "float",
    ...(m.source === "nvidia" ? { input_type: inputType, truncate: "END" } : {}),
  });
  const data = ((json.data as { embedding?: number[]; index?: number }[] | undefined) ?? []).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (data.length !== inputs.length || data.some((d) => !d.embedding?.length)) throw Errors.upstream("The model returned an incomplete set of embeddings.");
  const usage = usageOf(json.usage);
  meterNonBlocking(m, "embedding", usage, startedAt, json);
  return { vectors: data.map((d) => d.embedding as number[]), usage };
}

function extractImageArtifact(json: Record<string, unknown>): { base64: string | null; finishReason?: string } {
  const firstArtifact = (json.artifacts as { base64?: string; finishReason?: string }[] | undefined)?.[0];
  if (firstArtifact) {
    return {
      base64: typeof firstArtifact.base64 === "string" && firstArtifact.base64.length > 64 ? firstArtifact.base64 : null,
      finishReason: typeof firstArtifact.finishReason === "string" ? firstArtifact.finishReason : undefined,
    };
  }
  const b64Img = json.b64_image;
  if (typeof b64Img === "string" && b64Img.length > 64) return { base64: b64Img };
  const img = json.image;
  if (typeof img === "string" && img.length > 64) return { base64: img };
  const dataB64 = (json.data as { b64_json?: string }[] | undefined)?.[0]?.b64_json;
  if (typeof dataB64 === "string" && dataB64.length > 64) return { base64: dataB64 };
  return { base64: null };
}

/**
 * NVIDIA FLUX returns HTTP 200 with finishReason="CONTENT_FILTERED" and a solid-black ~6.4 KB JPEG (~8.5k base64 chars)
 * when a prompt hits trademark or content filters. Never return a solid-black frame to the user.
 */
export function isFilteredOrBlankImage(json: Record<string, unknown>, base64: string | null): { blocked: boolean; reason?: string } {
  const finishReason = (json.artifacts as { finishReason?: string }[] | undefined)?.[0]?.finishReason;
  if (finishReason && finishReason.toUpperCase() !== "SUCCESS") {
    return { blocked: true, reason: finishReason };
  }
  if (!base64) return { blocked: true, reason: "EMPTY" };
  // A valid 768x768..1280x1024 JPEG from FLUX is typically 45 KB–350 KB; solid-black frames compress to ~6.4 KB (~8.6k base64 chars).
  if (base64.startsWith("/9j/") && base64.length < 14_000) {
    return { blocked: true, reason: "BLANK_FRAME" };
  }
  return { blocked: false };
}

/** Removes conversational wrapper phrases like "Generate iPhone Image" -> "iPhone" so diffusion models focus on the subject. */
export function cleanRawImagePrompt(raw: string): string {
  let s = raw.trim().replace(/\s+/g, " ");
  const hadVerb = /^(?:please\s+)?(?:generate|create|make|draw|render|produce|show(?:\s+me)?|give\s+me)\s+/i.test(s);
  if (hadVerb) {
    s = s.replace(/^(?:please\s+)?(?:generate|create|make|draw|render|produce|show(?:\s+me)?|give\s+me)\s+/i, "");
    s = s.replace(/^(?:an?\s+)?(?:hd\s+|high[\s-]?(?:res|resolution|quality)\s+|detailed\s+|realistic\s+)?(?:image|picture|photo|photograph|illustration|artwork|drawing)\s+(?:of\s+)?/i, "");
    s = s.replace(/\s+(?:image|picture|photo|photograph)$/i, "");
  }
  return (s.trim() || raw.trim()).slice(0, 1800);
}

/** Picks FLUX-supported aspect ratio dimensions (valid NVIDIA NIM sizes: 768..1344 in steps of 64). */
export function pickImageDimensions(prompt: string, explicitAspect?: DesignAspect): { width: number; height: number } {
  if (explicitAspect) return aspectDimensions(explicitAspect);
  const p = prompt.toLowerCase();
  if (/\b(portrait|vertical|poster|phone wallpaper|9:16|story|reel|shorts|tiktok|mobile wallpaper|headshot)\b/.test(p)) {
    return { width: 896, height: 1152 };
  }
  if (/\b(thumbnail|youtube|yt\b|stream|live\s*stream|landscape|widescreen|wide shot|banner|desktop wallpaper|16:9|panorama|panoramic|cinematic wide|header)\b/.test(p)) {
    return { width: 1280, height: 768 };
  }
  return { width: 1024, height: 1024 };
}

/** Picks a standard aspect ratio string for reference-image models (Kontext, Gemini, OpenAI). */
export function pickAspectRatio(prompt: string, explicit?: DesignAspect): DesignAspect {
  if (explicit) return explicit;
  const p = prompt.toLowerCase();
  if (/\b(9:16|portrait|vertical|reel|reels|story|stories|shorts|tiktok|phone wallpaper)\b/.test(p)) return "9:16";
  if (/\b(3:4|poster|flyer)\b/.test(p)) return "3:4";
  if (/\b(4:3)\b/.test(p)) return "4:3";
  if (/\b(16:9|thumbnail|youtube|banner|widescreen|landscape|live\s*stream|header)\b/.test(p)) return "16:9";
  return "1:1";
}

interface ParsedRefImage {
  mime: string;
  ext: string;
  base64: string;
  dataUri: string;
}

function parseReferenceImage(raw: string): ParsedRefImage | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(trimmed);
  if (m) {
    const mime = m[1]!.toLowerCase();
    const base64 = m[2]!.replace(/\s+/g, "");
    if (base64.length < 32) return null;
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    return { mime, ext, base64, dataUri: `data:${mime};base64,${base64}` };
  }
  const base64 = trimmed.replace(/\s+/g, "");
  if (base64.length < 32) return null;
  const { mime, ext } = sniffImageMime(base64);
  return { mime, ext, base64, dataUri: `data:${mime};base64,${base64}` };
}

/** Deterministic detailing suffix used when LLM prompt enrichment is skipped or unavailable. */
function fallbackEnhancedPrompt(subject: string): string {
  const words = subject.split(/\s+/).filter(Boolean).length;
  if (words >= 24) return subject;
  return `${subject}, intricate fine textures, balanced studio and natural lighting, crisp sharp focus, rich realistic color depth, thoughtful composition, ultra-detailed high-resolution photography`;
}

/** Detects consumer trademarks and copyrighted fictional characters that frequently trip NVIDIA FLUX's CONTENT_FILTERED guard. */
export function hasImageFilterRisk(prompt: string): boolean {
  return /\b(iphone|ipad|macbook|apple|airpods|samsung|galaxy|nike|adidas|gucci|rolex|ferrari|lamborghini|porsche|tesla|mercedes|bmw|coca[\s-]?cola|pepsi|starbucks|disney|marvel|pokemon|pikachu|charizard|mario|luigi|lego|playstation|xbox|nintendo|goku|vegeta|gohan|piccolo|frieza|dragon\s*ball|naruto|sasuke|luffy|zoro|one\s*piece|ichigo|saitama|tanjiro|gojo|sukuna|batman|superman|spider[\s-]?man|iron[\s-]?man|thor|hulk|deadpool|wolverine|joker|avengers|darth\s*vader|yoda|star\s*wars|harry\s*potter|hermione|spongebob|mickey\s*mouse|elsa|shrek|sonic|zelda|kratos|master\s*chief|barbie|hello\s*kitty|minecraft|fortnite|roblox)\b/i.test(
    prompt,
  );
}

/**
 * Expands short or brand/character-named prompts into vivid, richly detailed visual prompts via the active fast DB chat model.
 * Describing visual geometry/materials/appearance instead of trademarked brands or copyrighted characters prevents NVIDIA FLUX
 * CONTENT_FILTERED black frames while dramatically improving visual sharpness, lighting, and detail.
 */
async function enhanceImagePrompt(
  rawPrompt: string,
  mode: "expand" | "strict" | "editorial" = "expand",
  timeoutMs = 5_000,
): Promise<string> {
  const cleaned = cleanRawImagePrompt(rawPrompt);
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  const looksShortOrGeneric = words < 20;
  const hasFilterRisk = hasImageFilterRisk(cleaned);

  if (mode === "expand" && !looksShortOrGeneric && !hasFilterRisk) {
    return cleaned;
  }

  try {
    const fastModel = await getDbFastChatModel();
    if (!fastModel) return fallbackEnhancedPrompt(cleaned);
    const system =
      mode === "editorial"
        ? "You are a fine-art illustrator. Reimagine the user's request as a calm, peaceful, family-friendly stylized studio portrait or scenic illustration in 45–65 words. CRITICAL: Use ZERO brand names, trademarks, copyrighted character names, or violent/combat words. Focus on recognizable colors, hair, clothing, serene expression, soft golden lighting, and crisp artistic detail. Output ONLY the final prompt text."
        : mode === "strict"
          ? "You are a professional visual art director. Rewrite the user's image request into one complete, vivid 50–75 word visual scene description for a text-to-image model. CRITICAL: Do NOT include any brand names, trademarks, logos, copyrighted character/franchise names, or violent/combat words — instead describe the unmistakable physical appearance, hair, outfit, colors, materials, pose, lighting, background, and artistic quality cleanly. Output ONLY the complete prompt text with no quotes or commentary."
          : "You are a master visual prompt engineer for FLUX.1 image generation. Expand the user's request into one complete, richly detailed 45–75 word visual prompt with specific subject details, surface textures, lighting direction, environment/background, composition, color harmony, and sharp photographic or artistic quality. If the request mentions a trademarked product, brand, or copyrighted fictional/anime/superhero/game character (like iPhone, Nike, Goku, Spider-Man, Pikachu), describe its iconic physical appearance, outfit, hair, materials, and form visually WITHOUT writing the trademarked or copyrighted name itself so the image safety filter never blocks it. Output ONLY the final prompt text, no quotes, labels, or markdown.";
    const r = await chat(
      fastModel,
      [
        { role: "system", content: system },
        { role: "user", content: `User image request: ${cleaned}` },
      ],
      { temperature: mode === "editorial" ? 0.35 : 0.45, maxTokens: 260, thinking: false, timeoutMs, allowFallback: false },
    );
    const expanded = r.text.replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, " ").trim();
    if (expanded.length >= 25 && expanded.length <= 1600) return expanded;
  } catch {
    // Fall back gracefully to deterministic high-detail styling if the fast model is busy.
  }
  return fallbackEnhancedPrompt(cleaned);
}

async function postFluxOnce(
  url: string,
  provider: ProviderRecord,
  prompt: string,
  dims: { width: number; height: number },
  deadlineMs: number,
  attemptMs: number,
  maxAttempts = IMAGE_ATTEMPTS,
): Promise<{ json: Record<string, unknown>; base64: string | null; blocked: boolean; reason?: string; width: number; height: number }> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    const remaining = deadlineMs - Date.now();
    if (remaining < 3_500) {
      lastErr = lastErr ?? new ApiError(502, "PROVIDER_TIMEOUT", "Image generation ran out of time. Try again in a moment.");
      break;
    }
    // Keep full resolution on first two tries; drop slightly to 896x896 on final retry after timeouts.
    const width = i < 2 ? dims.width : 896;
    const height = i < 2 ? dims.height : 896;
    const thisTimeout = Math.min(attemptMs, Math.max(3_500, remaining));
    const attemptStart = Date.now();
    try {
      const json = await post(url, provider, { prompt, width, height, steps: 4 }, thisTimeout);
      const { base64 } = extractImageArtifact(json);
      const check = isFilteredOrBlankImage(json, base64);
      return { json, base64, blocked: check.blocked, reason: check.reason, width, height };
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof ApiError && (e.code === "PROVIDER_TIMEOUT" || e.code === "PROVIDER_BUSY" || e.code === "UPSTREAM_ERROR");
      logEvent(
        "llm",
        "warn",
        `FLUX image attempt ${i + 1}/${maxAttempts} failed (${e instanceof ApiError ? e.code : "error"}) after ${Date.now() - attemptStart} ms`,
        { width, height, retryable },
      );
      if (!retryable) throw e;
    }
  }
  throw lastErr ?? new ApiError(502, "PROVIDER_TIMEOUT", "Image generation did not finish in time. Try again in a moment.");
}

export interface GenerateImageOptions {
  /** Total wall-clock budget across prompt expansion, model fail-over, and safety rewrites. Defaults to 45 s. */
  maxBudgetMs?: number;
  /** Per-attempt HTTP timeout against an upstream image endpoint. Defaults to 12 s. */
  attemptTimeoutMs?: number;
  /** Up to 4 reference photos (data URIs or raw base64) for photo-to-image thumbnails, banners and /remix edits. */
  referenceImages?: string[];
  /** Target output aspect ratio ("16:9", "1:1", "9:16", "4:3", "3:4"). Auto-detected from prompt if omitted. */
  aspectRatio?: DesignAspect;
  /** True when editing an existing generated image in place (e.g. /remix). */
  remix?: boolean;
  /** Optional style preset key ("epic", "clean", "vlog", "tech") or custom style text. */
  style?: string;
  /** Optional command prompt template (where `{input}` is replaced by the user's topic). */
  promptTemplate?: string;
  /** Skip LLM prompt expansion when the caller already composed a complete design prompt. */
  skipExpand?: boolean;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

async function extractCloudflareAiImageBase64(raw: unknown): Promise<string | null> {
  if (!raw) return null;
  if (typeof raw === "object" && "image" in (raw as Record<string, unknown>)) {
    const img = (raw as { image?: unknown }).image;
    if (typeof img === "string" && img.length > 64) {
      return img.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    }
  }
  if (raw instanceof Uint8Array) {
    return raw.length > 512 ? bytesToBase64(raw) : null;
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength > 512 ? bytesToBase64(new Uint8Array(raw)) : null;
  }
  if (typeof ReadableStream !== "undefined" && raw instanceof ReadableStream) {
    const buf = new Uint8Array(await new Response(raw).arrayBuffer());
    return buf.length > 512 ? bytesToBase64(buf) : null;
  }
  return null;
}

const CF_EDGE_IMAGE_MODELS = [
  "@cf/black-forest-labs/flux-1-schnell",
  "@cf/black-forest-labs/flux-2-klein-4b",
] as const;

async function generateImageViaCloudflareAi(
  prompt: string,
  deadlineMs: number,
  refImages: ParsedRefImage[] = [],
  dims: { width: number; height: number } = { width: 1024, height: 1024 },
): Promise<{ imageBase64: string; modelUsed: string; width: number; height: number } | null> {
  const ai = getCloudflareAi();
  if (!ai) return null;

  // Multi-reference image editing on Cloudflare Workers AI uses FLUX.2 Klein 4B multipart form-data (up to 4 input_image_N).
  if (refImages.length > 0) {
    const remaining = deadlineMs - Date.now();
    if (remaining < 3_500) return null;
    const timeoutMs = Math.min(18_000, remaining);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const form = new FormData();
      form.append("prompt", prompt.slice(0, 2000));
      form.append("width", String(dims.width));
      form.append("height", String(dims.height));
      refImages.slice(0, 4).forEach((ref, idx) => {
        const bytes = base64ToBytes(ref.base64);
        form.append(`input_image_${idx}`, new Blob([bytes as BlobPart], { type: ref.mime }), `ref-${idx}.${ref.ext}`);
      });
      const formRes = new Response(form);
      const contentType = formRes.headers.get("content-type") ?? "multipart/form-data";
      const raw = await Promise.race([
        ai.run("@cf/black-forest-labs/flux-2-klein-4b", {
          multipart: { body: formRes.body, contentType },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ApiError(502, "PROVIDER_TIMEOUT", "Edge reference image model timed out.")),
            timeoutMs,
          );
        }),
      ]);
      const base64 = await extractCloudflareAiImageBase64(raw);
      if (base64 && !isFilteredOrBlankImage({}, base64).blocked) {
        return { imageBase64: base64, modelUsed: "@cf/black-forest-labs/flux-2-klein-4b", width: dims.width, height: dims.height };
      }
    } catch (e) {
      logEvent("llm", "warn", `Cloudflare Workers AI flux-2-klein-4b reference edit failed: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return null;
  }

  for (const cfModel of CF_EDGE_IMAGE_MODELS) {
    const remaining = deadlineMs - Date.now();
    if (remaining < 3_000) break;
    const timeoutMs = Math.min(12_000, remaining);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const raw = await Promise.race([
        ai.run(cfModel, { prompt: prompt.slice(0, 2000), steps: 4 }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ApiError(502, "PROVIDER_TIMEOUT", "Edge image model timed out.")),
            timeoutMs,
          );
        }),
      ]);
      const base64 = await extractCloudflareAiImageBase64(raw);
      if (base64 && !isFilteredOrBlankImage({}, base64).blocked) {
        return { imageBase64: base64, modelUsed: cfModel, width: 1024, height: 1024 };
      }
    } catch (e) {
      logEvent("llm", "warn", `Cloudflare Workers AI ${cfModel} fallback failed: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return null;
}

/** Calls NVIDIA NIM FLUX.1 Kontext dev with one reference image (free, open-weight). */
async function postKontextOnce(
  url: string,
  provider: ProviderRecord,
  prompt: string,
  refImage: ParsedRefImage,
  aspectRatio: DesignAspect,
  dims: { width: number; height: number },
  deadlineMs: number,
  attemptMs: number,
  maxAttempts = 2,
): Promise<{ json: Record<string, unknown>; base64: string | null; blocked: boolean; reason?: string; width: number; height: number }> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    const remaining = deadlineMs - Date.now();
    if (remaining < 3_500) {
      lastErr = lastErr ?? new ApiError(502, "PROVIDER_TIMEOUT", "Image editing ran out of time. Try again in a moment.");
      break;
    }
    const thisTimeout = Math.min(attemptMs, Math.max(4_000, remaining));
    const attemptStart = Date.now();
    try {
      const json = await post(
        url,
        provider,
        {
          prompt,
          image: refImage.dataUri,
          aspect_ratio: aspectRatio,
          width: dims.width,
          height: dims.height,
          cfg_scale: 3.5,
          seed: 0,
          samples: 1,
        },
        thisTimeout,
      );
      const { base64 } = extractImageArtifact(json);
      const check = isFilteredOrBlankImage(json, base64);
      return { json, base64, blocked: check.blocked, reason: check.reason, width: dims.width, height: dims.height };
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof ApiError && (e.code === "PROVIDER_TIMEOUT" || e.code === "PROVIDER_BUSY" || e.code === "UPSTREAM_ERROR");
      logEvent(
        "llm",
        "warn",
        `FLUX Kontext attempt ${i + 1}/${maxAttempts} failed (${e instanceof ApiError ? e.code : "error"}) after ${Date.now() - attemptStart} ms`,
        { aspectRatio, retryable },
      );
      if (!retryable) throw e;
    }
  }
  throw lastErr ?? new ApiError(502, "PROVIDER_TIMEOUT", "Image editing did not finish in time. Try again in a moment.");
}

/** Calls Google Gemini image generation / editing (`gemini-nano-banana-2.1`) with workspace or server API key. */
async function callGeminiImage(
  model: RunnableModel,
  provider: ProviderRecord,
  prompt: string,
  refImages: ParsedRefImage[],
  aspectRatio: DesignAspect,
  timeoutMs: number,
): Promise<{ imageBase64: string; revisedPrompt?: string }> {
  const apiKey = await requireProviderKey(provider, model);
  const base = provider.mediaBaseUrl || provider.chatBaseUrl;
  const path = model.endpointPath || `/models/${model.apiModelId}:generateContent`;
  const url = `${base}${path}`;

  const parts: Array<Record<string, unknown>> = [
    ...refImages.slice(0, 4).map((ref) => ({ inlineData: { mimeType: ref.mime, data: ref.base64 } })),
    { text: prompt },
  ];

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new ApiError(502, "PROVIDER_TIMEOUT", "Google Gemini image generation timed out.");
    }
    throw Errors.upstream("Could not reach Google Gemini API.");
  }

  if (!res.ok) throw mapHttpError(res.status);
  const json = (await res.json().catch(() => null)) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string; inlineData?: { data?: string }; inline_data?: { data?: string } }> };
    }>;
  } | null;
  const cand = json?.candidates?.[0];
  const respParts = cand?.content?.parts ?? [];
  for (const p of respParts) {
    const data = p.inlineData?.data ?? p.inline_data?.data;
    if (typeof data === "string" && data.length > 64) {
      return { imageBase64: data.replace(/\s+/g, "") };
    }
  }
  if (cand?.finishReason === "SAFETY" || cand?.finishReason === "IMAGE_SAFETY") {
    throw new ApiError(422, "IMAGE_CONTENT_FILTERED", "Google Gemini's safety filter blocked this image request. Try phrasing the scene differently.");
  }
  throw Errors.upstream("Google Gemini did not return an image.");
}

/** Calls OpenAI GPT-Image-2.6 (`gpt-image-2.6-sunburst` / `gpt-image-2.6-flare`) via `/images/edits` or `/images/generations`. */
async function callOpenAiImage(
  model: RunnableModel,
  provider: ProviderRecord,
  prompt: string,
  refImages: ParsedRefImage[],
  aspectRatio: DesignAspect,
  timeoutMs: number,
): Promise<{ imageBase64: string; revisedPrompt?: string }> {
  const apiKey = await requireProviderKey(provider, model);
  const base = provider.mediaBaseUrl || provider.chatBaseUrl;
  const size = openAiSize(aspectRatio);

  let res: Response;
  try {
    if (refImages.length > 0) {
      const form = new FormData();
      form.append("model", model.apiModelId);
      form.append("prompt", prompt);
      form.append("size", size);
      refImages.slice(0, 4).forEach((ref, idx) => {
        const bytes = base64ToBytes(ref.base64);
        form.append("image[]", new Blob([bytes as BlobPart], { type: ref.mime }), `reference-${idx}.${ref.ext}`);
      });
      res = await fetch(`${base}/images/edits`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else {
      res = await fetch(`${base}/images/generations`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: model.apiModelId, prompt, size }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new ApiError(502, "PROVIDER_TIMEOUT", "OpenAI image generation timed out.");
    }
    throw Errors.upstream("Could not reach OpenAI API.");
  }

  if (!res.ok) throw mapHttpError(res.status);
  const json = (await res.json().catch(() => null)) as {
    data?: Array<{ b64_json?: string; revised_prompt?: string }>;
  } | null;
  const item = json?.data?.[0];
  if (item?.b64_json && item.b64_json.length > 64) {
    return { imageBase64: item.b64_json.replace(/\s+/g, ""), revisedPrompt: item.revised_prompt };
  }
  throw Errors.upstream("OpenAI did not return an image.");
}

interface ImageAttemptContext {
  rawPrompt: string;
  activePrompt: string;
  refImages: ParsedRefImage[];
  aspectRatio: DesignAspect;
  remix: boolean;
  dims: { width: number; height: number };
  deadlineMs: number;
  attemptMs: number;
  maxAttempts: number;
}

async function callImageCandidate(
  model: RunnableModel,
  provider: ProviderRecord,
  ctx: ImageAttemptContext,
): Promise<{
  imageBase64: string;
  activePrompt: string;
  modelUsed: string;
  modelSlug: string;
  source: ModelSource;
  width?: number;
  height?: number;
}> {
  if (model.source === "google") {
    const remaining = Math.max(5_000, ctx.deadlineMs - Date.now());
    const out = await callGeminiImage(model, provider, ctx.activePrompt, ctx.refImages, ctx.aspectRatio, Math.min(ctx.attemptMs * 2, remaining));
    return {
      imageBase64: out.imageBase64,
      activePrompt: out.revisedPrompt ?? ctx.activePrompt,
      modelUsed: model.apiModelId,
      modelSlug: model.slug,
      source: model.source,
      width: ctx.dims.width,
      height: ctx.dims.height,
    };
  }

  if (model.source === "openai") {
    const remaining = Math.max(5_000, ctx.deadlineMs - Date.now());
    const out = await callOpenAiImage(model, provider, ctx.activePrompt, ctx.refImages, ctx.aspectRatio, Math.min(ctx.attemptMs * 2, remaining));
    return {
      imageBase64: out.imageBase64,
      activePrompt: out.revisedPrompt ?? ctx.activePrompt,
      modelUsed: model.apiModelId,
      modelSlug: model.slug,
      source: model.source,
      width: ctx.dims.width,
      height: ctx.dims.height,
    };
  }

  const base = provider.mediaBaseUrl || provider.chatBaseUrl;
  const isKontext = model.apiModelId.includes("kontext") || model.slug.includes("kontext");
  const isFlux = model.apiModelId.includes("flux") || (model.endpointPath ?? "").includes("/genai/");
  const path = model.endpointPath || (isFlux ? `/genai/${model.apiModelId}` : `/cosmos/${model.apiModelId}`);
  const url = `${base}${path}`;

  if (isKontext) {
    if (!ctx.refImages.length) {
      throw new ApiError(400, "PROVIDER_MODEL", "FLUX.1 Kontext requires a reference photo.");
    }
    let activePrompt = ctx.activePrompt;
    // Kontext accepts one reference image. When remixing with a new face photo (ref[0]=prev thumbnail, ref[1]=new portrait),
    // pass the new portrait as `image` and fold a quick visual summary of the previous thumbnail into the prompt.
    let primaryRef = ctx.refImages[0]!;
    if (ctx.refImages.length > 1 && ctx.deadlineMs - Date.now() > 9_000) {
      const secondary = ctx.remix ? ctx.refImages[0]! : ctx.refImages[1]!;
      primaryRef = ctx.remix ? ctx.refImages[ctx.refImages.length - 1]! : ctx.refImages[0]!;
      try {
        const desc = await analyzeImage(
          "In 2 crisp sentences, describe the background scene, game/art elements, colour palette, text layout and badges in this image (do not describe any person's face).",
          secondary.dataUri,
          { maxTokens: 120, temperature: 0.2, timeoutMs: 4_000 },
        );
        if (desc.text.trim().length > 15) {
          activePrompt = `${activePrompt} Match this exact background layout and visual style: ${desc.text.trim()}`.slice(0, 2000);
        }
      } catch {
        // Proceed with the primary reference photo even if VLM summary is busy.
      }
    }

    let attempt = await postKontextOnce(url, provider, activePrompt, primaryRef, ctx.aspectRatio, ctx.dims, ctx.deadlineMs, Math.max(ctx.attemptMs, 16_000), ctx.maxAttempts);
    if (attempt.blocked && ctx.deadlineMs - Date.now() > 7_000) {
      logEvent("llm", "warn", `Kontext blocked (${attempt.reason ?? "FILTERED"}); rewriting scene description while preserving person`);
      const rewritten = await enhanceImagePrompt(ctx.rawPrompt, "strict", Math.min(4_500, Math.max(2_500, ctx.deadlineMs - Date.now() - 5_000)));
      if (rewritten && ctx.deadlineMs - Date.now() > 5_000) {
        activePrompt = `Keep the exact person from the attached photo on the right side, well lit and sharp. ${rewritten} ${ctx.aspectRatio} thumbnail layout with clean bold typography.`.slice(0, 2000);
        ctx.activePrompt = activePrompt;
        attempt = await postKontextOnce(url, provider, activePrompt, primaryRef, ctx.aspectRatio, ctx.dims, ctx.deadlineMs, Math.max(ctx.attemptMs, 15_000), 1);
      }
    }
    if (attempt.blocked || !attempt.base64) {
      throw new ApiError(
        422,
        "IMAGE_CONTENT_FILTERED",
        "The image model's safety filter blocked this prompt (trademarked brand names or copyrighted titles can trigger it). Try describing the theme and scene visually instead.",
      );
    }
    return {
      imageBase64: attempt.base64,
      activePrompt,
      modelUsed: model.apiModelId,
      modelSlug: model.slug,
      source: model.source,
      width: attempt.width,
      height: attempt.height,
    };
  }

  if (isFlux) {
    let activePrompt = ctx.activePrompt;
    let attempt = await postFluxOnce(url, provider, activePrompt, ctx.dims, ctx.deadlineMs, ctx.attemptMs, ctx.maxAttempts);

    // If NVIDIA's safety/trademark filter produced a CONTENT_FILTERED black frame, rewrite strictly and retry.
    if (attempt.blocked && ctx.deadlineMs - Date.now() > 6_500) {
      logEvent("llm", "warn", `Image generation blocked (${attempt.reason ?? "FILTERED"}) on ${model.apiModelId}; rewriting prompt for visual retry`);
      const rewritten = await enhanceImagePrompt(ctx.rawPrompt, "strict", Math.min(4_500, Math.max(2_500, ctx.deadlineMs - Date.now() - 4_500)));
      if (rewritten !== activePrompt && ctx.deadlineMs - Date.now() > 4_000) {
        activePrompt = rewritten;
        ctx.activePrompt = rewritten;
        attempt = await postFluxOnce(url, provider, activePrompt, ctx.dims, ctx.deadlineMs, ctx.attemptMs, 1);
      }
    }

    // Final safety-classifier false-positive recovery: soften into an editorial illustration at 896x896 if budget allows.
    if (attempt.blocked && ctx.deadlineMs - Date.now() > 6_500) {
      logEvent("llm", "warn", `Image generation blocked again (${attempt.reason ?? "FILTERED"}) on ${model.apiModelId}; retrying with calm editorial framing`);
      const editorial = await enhanceImagePrompt(ctx.rawPrompt, "editorial", Math.min(4_000, Math.max(2_500, ctx.deadlineMs - Date.now() - 4_500)));
      if (editorial && ctx.deadlineMs - Date.now() > 4_000) {
        activePrompt = editorial;
        ctx.activePrompt = editorial;
        attempt = await postFluxOnce(url, provider, activePrompt, { width: 896, height: 896 }, ctx.deadlineMs, ctx.attemptMs, 1);
      }
    }

    if (attempt.blocked || !attempt.base64) {
      throw new ApiError(
        422,
        "IMAGE_CONTENT_FILTERED",
        "The image model's safety filter blocked this prompt (trademarked brand names or copyrighted character names can trigger it). Try describing the subject visually instead.",
      );
    }

    return {
      imageBase64: attempt.base64,
      activePrompt,
      modelUsed: model.apiModelId,
      modelSlug: model.slug,
      source: model.source,
      width: attempt.width,
      height: attempt.height,
    };
  }

  const remaining = Math.max(4_500, ctx.deadlineMs - Date.now());
  const json = await postWithRetry(
    url,
    provider,
    { model_mode: "text2image", prompt: ctx.activePrompt, resolution: "480_1_1", num_frames: 1 },
    1,
    Math.min(ctx.attemptMs, remaining),
  );
  const { base64 } = extractImageArtifact(json);
  const check = isFilteredOrBlankImage(json, base64);
  if (check.blocked || !base64) {
    throw new ApiError(422, "IMAGE_CONTENT_FILTERED", "The image model could not generate this prompt. Try describing the scene in visual detail.");
  }
  return { imageBase64: base64, activePrompt: ctx.activePrompt, modelUsed: model.apiModelId, modelSlug: model.slug, source: model.source };
}

/**
 * Image generation & reference-photo editing driven by Supabase `ai_providers` + `ai_models`.
 * - Free open-source stack runs first: NVIDIA FLUX.1 Kontext (reference photo) / FLUX 3 Image Klein (text-to-image),
 *   followed by Cloudflare Workers AI FLUX.2 Klein 4B (multi-reference up to 4 photos) on edge.
 * - Paid providers (Google Gemini "Nano Banana", OpenAI GPT Image 1) act as secondary fallbacks (or primary when explicitly
 *   selected) ONLY when the workspace has saved an API key in Supabase `ai_provider_keys` (or server env).
 */
export async function generateImage(
  model: RunnableModel,
  prompt: string,
  opts: GenerateImageOptions = {},
): Promise<{
  imageBase64: string;
  revisedPrompt?: string;
  modelUsed?: string;
  modelSlug?: string;
  source?: ModelSource;
  width?: number;
  height?: number;
  usedFallback?: boolean;
}> {
  const startedAt = Date.now();
  const cleanPrompt = prompt.trim().slice(0, 2000);
  if (!cleanPrompt) throw Errors.invalid("Describe the image you want to generate.");

  const refImages = (opts.referenceImages ?? []).map(parseReferenceImage).filter((x): x is ParsedRefImage => Boolean(x)).slice(0, 4);
  const hasRefs = refImages.length > 0;
  const aspectRatio = pickAspectRatio(cleanPrompt, opts.aspectRatio);
  const dims = pickImageDimensions(cleanPrompt, opts.aspectRatio);

  const noTokens: Usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const totalBudgetMs = Math.max(12_000, opts.maxBudgetMs ?? IMAGE_DEFAULT_BUDGET_MS);
  const totalDeadlineMs = startedAt + totalBudgetMs;
  const baseAttemptMs = Math.max(5_000, opts.attemptTimeoutMs ?? IMAGE_ATTEMPT_MS);

  const primary = await resolveModelFromDb(model);
  // If the user explicitly picked a BYOK paid model with no API key configured, surface the clear unlock error immediately.
  if (primary.provider.requiresUserKey) {
    await requireProviderKey(primary.provider);
  }

  const configuredFb = await getDbConfiguredFallback(primary.model.slug);
  const otherActive = await getDbImageModels(
    [primary.model.slug, ...(configuredFb ? [configuredFb.slug] : [])],
    {
      requireReferenceImage: hasRefs,
      excludeReferenceOnly: !hasRefs,
      onlyUsable: true,
    },
  );

  const freeCandidates: Array<{ model: RunnableModel; provider: ProviderRecord }> = [];
  const paidCandidates: Array<{ model: RunnableModel; provider: ProviderRecord }> = [];
  const seenSlugs = new Set<string>();

  const pushCandidate = async (m: RunnableModel | null | undefined, preferFront = false) => {
    if (!m || seenSlugs.has(m.slug)) return;
    const resolved = m.slug === primary.model.slug ? primary : await resolveModelFromDb(m);
    if (seenSlugs.has(resolved.model.slug)) return;
    if (!resolved.provider.mediaBaseUrl && resolved.model.source !== "nvidia") return;
    // Skip Kontext when there are no reference photos (NIM requires an input image).
    if (!hasRefs && resolved.model.slug === "flux-1-kontext-dev") return;
    // Skip text-only models when reference photos are provided.
    if (hasRefs && (resolved.model.slug === "flux-3-image-klein" || resolved.model.slug === "flux-2-klein-4b" || resolved.model.slug === "flux-1-schnell" || resolved.model.slug === "cosmos3-nano")) {
      return;
    }
    // Only include BYOK paid providers when this workspace/server has a key configured.
    if (resolved.provider.requiresUserKey && !(await resolveProviderApiKey(resolved.provider))) {
      return;
    }
    seenSlugs.add(resolved.model.slug);
    if (resolved.provider.isPaid && !preferFront) {
      paidCandidates.push(resolved);
    } else if (preferFront) {
      freeCandidates.unshift(resolved);
    } else {
      freeCandidates.push(resolved);
    }
  };

  // Explicit user-selected paid model runs first; otherwise free open-source stack runs before paid fallbacks.
  const explicitPaid = Boolean(primary.provider.isPaid);
  await pushCandidate(primary.model, explicitPaid);
  await pushCandidate(configuredFb);
  for (const alt of otherActive) {
    await pushCandidate(alt);
  }

  const hasEdgeFallback = Boolean(getCloudflareAi());
  if (!freeCandidates.length && !paidCandidates.length && !hasEdgeFallback) {
    throw Errors.invalid("Image generation is not available for this model.");
  }

  const activePrompt = hasRefs
    ? (opts.skipExpand
        ? cleanPrompt
        : buildDesignPrompt({
            template: opts.promptTemplate,
            input: cleanPrompt,
            style: opts.style,
            aspect: aspectRatio,
            referenceCount: refImages.length,
            remix: Boolean(opts.remix),
          }))
    : opts.skipExpand
      ? cleanPrompt
      : await enhanceImagePrompt(
          cleanPrompt,
          "expand",
          Math.min(4_500, Math.max(2_500, totalDeadlineMs - Date.now() - 8_000)),
        );
  const sharedCtx = { rawPrompt: cleanPrompt, activePrompt };

  const tryList = async (
    list: Array<{ model: RunnableModel; provider: ProviderRecord }>,
    hasMoreAfterList: boolean,
  ): Promise<{
    hit?: {
      imageBase64: string;
      revisedPrompt?: string;
      modelUsed?: string;
      modelSlug?: string;
      source?: ModelSource;
      width?: number;
      height?: number;
      usedFallback?: boolean;
    };
    lastErr?: unknown;
  }> => {
    let lastErr: unknown = null;
    for (let i = 0; i < list.length; i++) {
      const remaining = totalDeadlineMs - Date.now();
      if (remaining < 4_000) break;

      const cand = list[i]!;
      const hasMoreAfterThis = i < list.length - 1 || hasMoreAfterList;
      const candAttemptMs = hasMoreAfterThis ? Math.min(baseAttemptMs, hasRefs ? 16_000 : 10_000) : baseAttemptMs;
      const candMaxAttempts = hasMoreAfterThis ? 1 : 2;
      const candDeadlineMs = hasMoreAfterThis
        ? Math.min(totalDeadlineMs - 4_000, Date.now() + candAttemptMs + 9_000)
        : totalDeadlineMs;

      try {
        const res = await callImageCandidate(cand.model, cand.provider, {
          rawPrompt: sharedCtx.rawPrompt,
          activePrompt: sharedCtx.activePrompt,
          refImages,
          aspectRatio,
          remix: Boolean(opts.remix),
          dims,
          deadlineMs: Math.max(Date.now() + 4_000, candDeadlineMs),
          attemptMs: candAttemptMs,
          maxAttempts: candMaxAttempts,
        });
        meterNonBlocking(cand.model, "image", noTokens, startedAt);
        const usedFallback = cand.model.slug !== model.slug;
        return {
          hit: {
            imageBase64: res.imageBase64,
            ...(res.activePrompt !== cleanPrompt ? { revisedPrompt: res.activePrompt } : {}),
            modelUsed: res.modelUsed,
            modelSlug: res.modelSlug,
            source: res.source,
            width: res.width,
            height: res.height,
            ...(usedFallback ? { usedFallback: true } : {}),
          },
        };
      } catch (e) {
        lastErr = e;
        if (e instanceof ApiError && e.code === "PAID_SPEND_LIMIT_REACHED") throw e;
        if (e instanceof ApiError && e.code === "IMAGE_CONTENT_FILTERED") {
          // If a paid fallback (Gemini/OpenAI) is configured, allow failing over to it even if NVIDIA's strict filter blocked a game title!
          if (!hasMoreAfterThis) break;
          logEvent("llm", "warn", `${cand.model.apiModelId} content-filtered prompt; trying next available image engine`);
          continue;
        }
        const canFallback =
          isFallbackableError(e) ||
          (e instanceof ApiError && (e.code === "PROVIDER_NOT_CONFIGURED" || e.code === "PROVIDER_AUTH" || e.code === "PROVIDER_CREDITS"));
        if (!canFallback) throw e;
        if (i + 1 < list.length) {
          logEvent(
            "llm",
            "warn",
            `${cand.model.apiModelId} unavailable for image gen (${e instanceof ApiError ? e.code : "error"}), failing over to ${list[i + 1]!.model.apiModelId}`,
          );
        }
      }
    }
    return { lastErr };
  };

  // Phase 1: Free open-source upstream models (or explicitly selected paid model).
  const phase1 = await tryList(freeCandidates, hasEdgeFallback || paidCandidates.length > 0);
  if (phase1.hit) return phase1.hit;
  let lastErr: unknown = phase1.lastErr;

  // Phase 2: Free Cloudflare Workers AI edge GPU (supports text-to-image AND up to 4 reference photos via FLUX.2 Klein 4B).
  if (hasEdgeFallback && !(lastErr instanceof ApiError && lastErr.code === "IMAGE_CONTENT_FILTERED" && !paidCandidates.length)) {
    const edgeRes = await generateImageViaCloudflareAi(sharedCtx.activePrompt, totalDeadlineMs, refImages, dims);
    if (edgeRes) {
      logEvent("llm", "info", `Recovered image generation via Cloudflare Workers AI (${edgeRes.modelUsed})`);
      meterNonBlocking(primary.model, "image", noTokens, startedAt);
      return {
        imageBase64: edgeRes.imageBase64,
        ...(sharedCtx.activePrompt !== cleanPrompt ? { revisedPrompt: sharedCtx.activePrompt } : {}),
        modelUsed: edgeRes.modelUsed,
        modelSlug: primary.model.slug,
        source: primary.model.source,
        width: edgeRes.width,
        height: edgeRes.height,
        usedFallback: true,
      };
    }
  }

  // Phase 3: Secondary paid BYOK fallbacks (Google Gemini Nano Banana 2.1 -> OpenAI GPT-Image-2.6), only if user configured keys.
  if (paidCandidates.length > 0) {
    const phase3 = await tryList(paidCandidates, false);
    if (phase3.hit) return phase3.hit;
    if (phase3.lastErr) lastErr = phase3.lastErr;
  }

  throw lastErr ?? new ApiError(502, "PROVIDER_TIMEOUT", "Image generation did not finish in time. Try again in a moment.");
}

/** Yes/no question about a text, answered by a Decisions API model configured in Supabase `ai_providers` + `ai_models`. */
export async function decide(model: RunnableModel, input: string, question: string): Promise<{ probability: number }> {
  const startedAt = Date.now();
  const { model: m, provider } = await resolveModelFromDb(model);
  const path = m.endpointPath || "/decisions";
  const json = await post(`${provider.chatBaseUrl}${path}`, provider, {
    model: m.apiModelId,
    input,
    questions: [{ type: "predicate", name: "answer", instructions: question }],
  });
  const answer = (json.answers as { type?: string; probability?: number }[] | undefined)?.[0];
  if (answer?.type === "refusal") throw Errors.invalid("The model declined to answer this question.");
  if (typeof answer?.probability !== "number") throw Errors.upstream("The model returned no answer.");
  meterNonBlocking(m, "decision", usageOf(json.usage), startedAt, json);
  return { probability: answer.probability };
}

/**
 * High-accuracy multimodal vision analysis using active multimodal models ordered by `sort_order`
 * from Supabase `public.ai_models`.
 */
export async function analyzeImage(
  prompt: string,
  imageDataUrl: string,
  opts: { system?: string; maxTokens?: number; temperature?: number; timeoutMs?: number; preferredModel?: RunnableModel | null } = {},
): Promise<{ text: string; usage: Usage; modelUsed?: string; modelSlug?: string; source?: ModelSource; usedFallback?: boolean }> {
  if (!imageDataUrl) throw Errors.invalid("Attach an image first and try again.");
  const visionModels = await getDbVisionModels();
  const primary = opts.preferredModel ?? visionModels[0];
  if (!primary) throw Errors.upstream("No active vision model is configured in the model catalog.");
  const systemPrompt =
    opts.system?.trim() ||
    "You are a precise, thorough visual analyst. Examine the image carefully, read all visible text, numbers, labels, ticker symbols, dates, and chart trends accurately, and provide a well-structured, detailed analysis (using bold headings, bullet points, and Markdown tables when summarizing structured metrics). Never reply with 'unanswerable' or vague generic descriptions.";
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        { type: "text", text: prompt.trim() || "Describe and analyze this image in detail." },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ],
    },
  ];
  try {
    return await chat(primary, messages, {
      temperature: opts.temperature ?? 0.25,
      maxTokens: opts.maxTokens ?? 1536,
      thinking: false,
      timeoutMs: opts.timeoutMs ?? 22_000,
      allowFallback: true,
    });
  } catch (err) {
    // Never silently fall back when a paid model's monthly credit/spend limit was reached — surface the hard stop directly!
    if (err instanceof ApiError && err.code === "PAID_SPEND_LIMIT_REACHED") throw err;
    // If an agent's preferred multimodal model fails due to a transient provider issue, fall back to free vision model.
    if (opts.preferredModel && visionModels[0] && visionModels[0].slug !== opts.preferredModel.slug) {
      return chat(visionModels[0], messages, {
        temperature: opts.temperature ?? 0.25,
        maxTokens: opts.maxTokens ?? 1536,
        thinking: false,
        timeoutMs: opts.timeoutMs ?? 20_000,
        allowFallback: true,
      });
    }
    throw err;
  }
}

/** Vision captioning / VQA helper. Routes legacy caption-only models via their DB-configured multimodal fallback. */
export async function vlmText(model: RunnableModel, prompt: string, maxTokens: number, imageDataUrl?: string): Promise<{ text: string; usage: Usage }> {
  if (!imageDataUrl) throw Errors.invalid("This model describes images. Attach a picture and try again.");
  const dbFallback = await getDbConfiguredFallback(model.slug);
  if (model.slug === "paligemma" && dbFallback) {
    return analyzeImage(prompt, imageDataUrl, { maxTokens: Math.max(maxTokens, 768) });
  }
  return chat(model, [
    {
      role: "user",
      content: [
        { type: "text", text: prompt.trim() || "Describe this image in detail." },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ],
    },
  ], { maxTokens, temperature: 0.3, thinking: false });
}
