/**
 * Per-model token & image pricing (USD) plus USD <-> INR conversion helpers.
 * Pure functions so they work identically in backend metering, analytics, browser UI, and unit tests.
 */

export interface ModelPriceRate {
  /** USD per 1,000,000 input/prompt tokens. */
  inputPerMTok: number;
  /** USD per 1,000,000 output/completion tokens. */
  outputPerMTok: number;
  /** Flat USD estimate per generated image when `kind === "image"`. */
  perImageUsd?: number;
  /** True when the provider bills per call on the workspace's API key. */
  isPaid: boolean;
}

/** Standard list prices (USD) for current active Google Gemini (4 / 3.x / Nano Banana 2.1) & OpenAI (GPT-6 / 5.6 / GPT-Image-2.6) models. Free NVIDIA models default to $0. */
export const MODEL_PRICING_USD: Record<string, ModelPriceRate> = {
  // Google Gemini 4 & 3.x Multimodal / OCR
  "gemini-4-carbon": { inputPerMTok: 4.0, outputPerMTok: 20.0, isPaid: true },
  "gemini-4-neon": { inputPerMTok: 3.0, outputPerMTok: 15.0, isPaid: true },
  "gemini-4-hydrogen": { inputPerMTok: 1.5, outputPerMTok: 7.5, isPaid: true },
  "gemini-3-8-flash": { inputPerMTok: 0.75, outputPerMTok: 3.75, isPaid: true },
  "gemini-3-6-flash": { inputPerMTok: 0.50, outputPerMTok: 2.50, isPaid: true },
  "gemini-nano-banana-2-1": { inputPerMTok: 1.5, outputPerMTok: 30.0, perImageUsd: 0.034, isPaid: true },
  // OpenAI GPT-6 & GPT-5.6 Multimodal / OCR + GPT-Image-2.6
  "gpt-6-2-astra": { inputPerMTok: 8.0, outputPerMTok: 40.0, isPaid: true },
  "gpt-6-2-sol": { inputPerMTok: 2.0, outputPerMTok: 10.0, isPaid: true },
  "gpt-6-1-terra": { inputPerMTok: 1.0, outputPerMTok: 5.0, isPaid: true },
  "gpt-6-luna": { inputPerMTok: 0.10, outputPerMTok: 0.50, isPaid: true },
  "gpt-5-6-sol": { inputPerMTok: 1.50, outputPerMTok: 7.50, isPaid: true },
  "gpt-5-6-luna": { inputPerMTok: 0.15, outputPerMTok: 0.60, isPaid: true },
  "gpt-image-2-6-sunburst": { inputPerMTok: 5.0, outputPerMTok: 30.0, perImageUsd: 0.04, isPaid: true },
  "gpt-image-2-6-flare": { inputPerMTok: 5.0, outputPerMTok: 30.0, perImageUsd: 0.025, isPaid: true },
};

/** Fallback USD -> INR exchange rate when live FX lookup is offline or unconfigured. */
export const DEFAULT_USD_TO_INR = 86.5;

export function isPaidModelSource(source: string): boolean {
  return source === "google" || source === "openai";
}

export function getModelPriceRate(slug: string, apiModelId?: string): ModelPriceRate | null {
  if (MODEL_PRICING_USD[slug]) return MODEL_PRICING_USD[slug]!;
  if (apiModelId) {
    const norm = apiModelId.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (MODEL_PRICING_USD[norm]) return MODEL_PRICING_USD[norm]!;
  }
  return null;
}

/** Computes estimated USD charge for a single model call from token counts (or per-image flat rate). */
export function estimateModelCostUsd(opts: {
  slug: string;
  apiModelId?: string;
  kind: "chat" | "embedding" | "image" | "decision" | "vision";
  promptTokens: number;
  completionTokens: number;
}): number {
  const rate = getModelPriceRate(opts.slug, opts.apiModelId);
  if (!rate) return 0;
  if (opts.kind === "image" && typeof rate.perImageUsd === "number") {
    return rate.perImageUsd;
  }
  const inCost = (Math.max(0, opts.promptTokens) * rate.inputPerMTok) / 1_000_000;
  const outCost = (Math.max(0, opts.completionTokens) * rate.outputPerMTok) / 1_000_000;
  return inCost + outCost;
}

export function usdToInr(usd: number, rate = DEFAULT_USD_TO_INR): number {
  return Number((Math.max(0, usd) * rate).toFixed(4));
}

export function inrToUsd(inr: number, rate = DEFAULT_USD_TO_INR): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return Number((Math.max(0, inr) / rate).toFixed(6));
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(n < 1 ? 4 : 2)}`;
}

export function formatInr(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "₹0.00";
  if (n < 0.01) return `₹${n.toFixed(4)}`;
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 3 : 2 })}`;
}
