import { describe, it } from "node:test";
import { expect } from "./expect";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  shouldDeliverNotification,
} from "../src/lib/notifications";
import {
  ALL_SLASH_COMMAND_SUGGESTIONS,
  getCommandAutoFill,
  getQuickPromptsForCommand,
} from "../src/server/ai/command-autofill";
import {
  canPowerAgent,
  MODEL_CATALOG,
  PROVIDER_CATALOG,
  supportsImageInput,
  supportsReferenceImage,
  type ModelDto,
} from "../src/server/ai/model-catalog";
import {
  DEFAULT_USD_TO_INR,
  estimateModelCostUsd,
  formatInr,
  formatUsd,
  inrToUsd,
  isPaidModelSource,
  usdToInr,
} from "../src/server/ai/pricing";
import { formatModelPriceHint, matchesFilter, quickStart } from "../../frontend/src/lib/model-format";

describe("Latest OpenAI (GPT-6 / 5.6 / GPT-Image-2.6) & Google Gemini (4 / 3.x / Nano Banana 2.1) models", () => {
  const activePaidChatSlugs = [
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-4-hydrogen",
    "gemini-3-8-flash",
    "gemini-3-6-flash",
    "gpt-6-2-astra",
    "gpt-6-2-sol",
    "gpt-6-1-terra",
    "gpt-6-luna",
    "gpt-5-6-sol",
    "gpt-5-6-luna",
  ];

  const activePaidImageSlugs = [
    "gemini-nano-banana-2-1",
    "gpt-image-2-6-sunburst",
    "gpt-image-2-6-flare",
  ];

  const removedDeprecatedSlugs = [
    "gpt-4o",
    "gpt-4-1",
    "gpt-4-1-mini",
    "o4-mini",
    "gpt-image-1",
    "gemini-2-5-flash",
    "gemini-2-5-pro",
    "gemini-2-5-flash-lite",
    "gemini-2-5-flash-image",
  ];

  it("removes all deprecated GPT-4, o4-mini, gpt-image-1 and Gemini 2.5 models from MODEL_CATALOG", () => {
    for (const oldSlug of removedDeprecatedSlugs) {
      expect(MODEL_CATALOG.some((m) => m.slug === oldSlug)).toBe(false);
    }
  });

  it("registers all active Gemini 4 / 3.x and OpenAI GPT-6 / 5.6 multimodal OCR models + latest image models", () => {
    for (const slug of activePaidChatSlugs) {
      const m = MODEL_CATALOG.find((x) => x.slug === slug);
      expect(Boolean(m)).toBe(true);
      expect(canPowerAgent(m!)).toBe(true);
      expect(supportsImageInput(m!)).toBe(true);
      expect(m!.capabilities.includes("OCR")).toBe(true);
      expect(m!.isFree).toBe(false);
      expect(isPaidModelSource(m!.source)).toBe(true);
    }
    for (const slug of activePaidImageSlugs) {
      const m = MODEL_CATALOG.find((x) => x.slug === slug);
      expect(Boolean(m)).toBe(true);
      expect(supportsReferenceImage(m!)).toBe(true);
      expect(m!.isFree).toBe(false);
      expect(isPaidModelSource(m!.source)).toBe(true);
    }
  });

  it("routes Google chat models to /v1beta/openai with Bearer auth and Nano Banana 2.1 with x-goog-api-key", () => {
    const google = PROVIDER_CATALOG.find((p) => p.source === "google")!;
    expect(google.chatBaseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(google.mediaBaseUrl).toBe("https://generativelanguage.googleapis.com/v1beta");

    const flash = MODEL_CATALOG.find((m) => m.slug === "gemini-3-8-flash")!;
    const flashDto = { ...flash, id: "id-1", favorite: false } as ModelDto;
    expect(quickStart(flashDto, "curl")).toContain("Authorization: Bearer $GEMINI_API_KEY");
    expect(quickStart(flashDto, "curl")).toContain("/v1beta/openai/chat/completions");

    const img = MODEL_CATALOG.find((m) => m.slug === "gemini-nano-banana-2-1")!;
    const imgDto = { ...img, id: "id-2", favorite: false } as ModelDto;
    expect(quickStart(imgDto, "curl")).toContain("x-goog-api-key: $GEMINI_API_KEY");
  });

  it("matches OCR & Vision catalog filter cleanly and excludes pure image-generation models", () => {
    const asDto = (slug: string) => ({ ...MODEL_CATALOG.find((m) => m.slug === slug)!, id: slug, favorite: false }) as ModelDto;
    expect(matchesFilter(asDto("gemini-4-carbon"), "ocr")).toBe(true);
    expect(matchesFilter(asDto("gpt-6-2-sol"), "ocr")).toBe(true);
    expect(matchesFilter(asDto("gpt-6-luna"), "ocr")).toBe(true);
    expect(matchesFilter(asDto("nemotron-3-5-super-vl-120b-a12b"), "ocr")).toBe(true);
    expect(matchesFilter(asDto("flux-3-image-klein"), "ocr")).toBe(false);
    expect(matchesFilter(asDto("gpt-image-2-6-sunburst"), "ocr")).toBe(false);
  });
});

describe("INR & USD pricing, conversion, and critical limit-reached email + in-app alerts", () => {
  it("estimates USD token and image costs for active paid models and $0 for free NVIDIA models", () => {
    // 1M input ($0.10) + 1M output ($0.50) on gpt-6-luna = $0.60
    const lunaCost = estimateModelCostUsd({
      slug: "gpt-6-luna",
      kind: "chat",
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
    });
    expect(Number(lunaCost.toFixed(4))).toBe(0.6);

    // 100K input ($0.40) + 50K output ($1.00) on gemini-4-carbon = $1.40
    const carbonCost = estimateModelCostUsd({
      slug: "gemini-4-carbon",
      kind: "vision",
      promptTokens: 100_000,
      completionTokens: 50_000,
    });
    expect(Number(carbonCost.toFixed(4))).toBe(1.4);

    const imgCost = estimateModelCostUsd({
      slug: "gpt-image-2-6-sunburst",
      kind: "image",
      promptTokens: 0,
      completionTokens: 0,
    });
    expect(imgCost).toBe(0.04);

    const bananaCost = estimateModelCostUsd({
      slug: "gemini-nano-banana-2-1",
      kind: "image",
      promptTokens: 0,
      completionTokens: 0,
    });
    expect(bananaCost).toBe(0.034);

    const freeCost = estimateModelCostUsd({
      slug: "nemotron-3-5-lightning-30b-a3b",
      kind: "chat",
      promptTokens: 500_000,
      completionTokens: 200_000,
    });
    expect(freeCost).toBe(0);
  });

  it("converts between USD and INR and formats currency strings cleanly", () => {
    const inr = usdToInr(10, 86.5);
    expect(inr).toBe(865);
    expect(Number(inrToUsd(865, 86.5).toFixed(2))).toBe(10);
    expect(formatUsd(1.25)).toBe("$1.25");
    expect(formatInr(865)).toContain("₹865.00");

    const sol = MODEL_CATALOG.find((m) => m.slug === "gpt-6-2-sol")!;
    const hint = formatModelPriceHint(sol, DEFAULT_USD_TO_INR);
    expect(Boolean(hint && hint.includes("$2") && hint.includes("₹"))).toBe(true);

    const freeModel = MODEL_CATALOG.find((m) => m.slug === "nemotron-3-5-lightning-30b-a3b")!;
    expect(formatModelPriceHint(freeModel)).toBe(null);
  });

  it("delivers paid_spend_limit_reached as a critical billing alert via BOTH in-app notification and email even during quiet hours", () => {
    const quietAt23 = new Date("2026-12-04T17:30:00Z"); // 23:00 Asia/Kolkata (inside default quiet hours 22:00-07:00)
    const decision = shouldDeliverNotification("paid_spend_limit_reached", DEFAULT_NOTIFICATION_SETTINGS, {
      emailKey: "billing",
      now: quietAt23,
    });
    expect(decision.critical).toBe(true);
    expect(decision.category).toBe("billing");
    expect(decision.sendInApp).toBe(true);
    expect(decision.sendEmail).toBe(true);
    expect(decision.actionUrl).toBe("/analytics");
  });
});

describe("command auto-fill & image-to-prompt specs", () => {
  it("provides auto-fill defaults, quick prompts, and image prompt tasks for built-in commands", () => {
    for (const cmd of ["describe", "ocr", "thumbnail", "remix", "stock", "search", "translate", "code"]) {
      const spec = getCommandAutoFill(`/${cmd}`);
      expect(spec.command).toBe(cmd);
      expect(spec.defaultPrompt.length > 20).toBe(true);
      expect(spec.imagePromptTask.length > 30).toBe(true);
      expect(getQuickPromptsForCommand(cmd).length >= 1).toBe(true);
    }
    expect(ALL_SLASH_COMMAND_SUGGESTIONS.length >= 15).toBe(true);
  });

  it("synthesizes smart auto-fill specs for arbitrary custom user commands", () => {
    const customImg = getCommandAutoFill("flyer", "image", "Modern café flyer", "Design a café flyer");
    expect(customImg.command).toBe("flyer");
    expect(customImg.imagePromptTask).toContain("/flyer");
    expect(customImg.quickPrompts.length >= 2).toBe(true);

    const customChat = getCommandAutoFill("/invoice_check@my_bot", "chat", "Audit invoice line items", "Invoice auditor");
    expect(customChat.command).toBe("invoice_check");
    expect(customChat.defaultPrompt).toContain("Audit invoice line items");
    expect(customChat.imagePromptTask).toContain("/invoice_check");
  });
});
