import { describe, it } from "node:test";
import { expect } from "./expect";
import {
  aspectDimensions,
  aspectForCommand,
  buildDesignPrompt,
  defaultTemplateForCommand,
  detectNaturalDesignCommand,
  openAiSize,
  resolveDesignStyle,
} from "../src/server/ai/design-prompts";
import { isModelAvailable, MODEL_CATALOG, PROVIDER_CATALOG, supportsReferenceImage } from "../src/server/ai/model-catalog";
import { generateImage, pickAspectRatio } from "../src/server/ai/provider";
import { __setTestCloudflareBindings } from "../src/server/cloudflare/bindings";
import { clearModelRegistryCache, demoModels, getDbImageModels } from "../src/server/services/ai-models";
import { precheckKeyFormat, validateProviderApiKey } from "../src/server/services/provider-key-validator";
import { AGENT_TEMPLATES, findAgentTemplate } from "../../frontend/src/lib/agent-templates";

describe("Reference-photo design prompts & natural Telegram intent", () => {
  it("composes thumbnail and remix prompts preserving face identity and aspect ratio", () => {
    const thumb = buildDesignPrompt({
      template: defaultTemplateForCommand("thumbnail"),
      input: "Assassin's Creed Shadows LIVE STREAM",
      style: "1",
      aspect: "16:9",
      referenceCount: 1,
    });
    expect(thumb).toContain("Assassin's Creed Shadows LIVE STREAM");
    expect(thumb).toContain("Keep the person's face");
    expect(thumb).toContain("epic cinematic gaming thumbnail");
    expect(thumb).toContain("16:9");

    const remix = buildDesignPrompt({
      input: "Use my this image and make LIVE badge brighter",
      aspect: "16:9",
      referenceCount: 2,
      remix: true,
    });
    expect(remix).toContain("Apply ONLY the requested change");
    expect(remix).toContain("Use my this image");
  });

  it("maps design commands and prompt keywords to the right aspect ratios & dimensions", () => {
    expect(aspectForCommand("thumbnail", "gaming")).toBe("16:9");
    expect(aspectForCommand("banner", "channel")).toBe("16:9");
    expect(aspectForCommand("reel", "vlog")).toBe("9:16");
    expect(aspectForCommand("poster", "sale")).toBe("3:4");
    expect(aspectForCommand("logo", "brand")).toBe("1:1");
    expect(pickAspectRatio("YouTube live stream thumbnail")).toBe("16:9");
    expect(aspectDimensions("16:9")).toEqual({ width: 1280, height: 704 });
    expect(openAiSize("16:9")).toBe("1536x1024");
    expect(openAiSize("9:16")).toBe("1024x1536");
    expect(resolveDesignStyle("2")).toContain("clean minimal");
    expect(resolveDesignStyle("cyberpunk gold")).toBe("cyberpunk gold");
  });

  it("detects ChatGPT-style natural thumbnail and remix captions", () => {
    expect(detectNaturalDesignCommand("I want assassin's creed shadows Live stream thumbnail", { hasImageCommands: true })).toEqual({
      kind: "design",
      command: "thumbnail",
    });
    expect(detectNaturalDesignCommand("Use my this image", { isReplyToBotPhoto: true, hasLastResult: true })).toEqual({
      kind: "remix",
      command: "remix",
    });
    expect(detectNaturalDesignCommand("What text is in this chart?", { hasImageCommands: false })).toBe(null);
  });
});

describe("Paid BYOK providers, free-first reference image fallback & creative templates", () => {
  it("locks paid models until their API key is present and unlocks free Kontext immediately", async () => {
    const prevGem = process.env.GEMINI_API_KEY;
    const prevOai = process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    clearModelRegistryCache();
    try {
      const list = demoModels();
      const kontext = list.find((m) => m.slug === "flux-1-kontext-dev")!;
      const gemini = list.find((m) => m.slug === "gemini-nano-banana-2-1")!;
      const openai = list.find((m) => m.slug === "gpt-image-2-6-sunburst")!;
      expect(supportsReferenceImage(kontext)).toBe(true);
      expect(supportsReferenceImage(gemini)).toBe(true);
      expect(supportsReferenceImage(openai)).toBe(true);
      expect(isModelAvailable(kontext)).toBe(true);
      expect(isModelAvailable(gemini)).toBe(false);
      expect(isModelAvailable(openai)).toBe(false);

      const refOnly = await getDbImageModels([], { requireReferenceImage: true, onlyUsable: true });
      expect(refOnly.map((m) => m.slug)).toEqual(["flux-1-kontext-dev"]);

      // Once GEMINI_API_KEY is added, Gemini becomes available as secondary reference-image fallback after free Kontext.
      process.env.GEMINI_API_KEY = "AIzaSyTestKey1234567890";
      clearModelRegistryCache();
      const refWithGem = await getDbImageModels([], { requireReferenceImage: true, onlyUsable: true });
      expect(refWithGem.map((m) => m.slug)).toEqual(["flux-1-kontext-dev", "gemini-nano-banana-2-1"]);
      expect(isModelAvailable(demoModels().find((m) => m.slug === "gemini-nano-banana-2-1")!)).toBe(true);
    } finally {
      if (prevGem === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGem;
      if (prevOai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prevOai;
      clearModelRegistryCache();
    }
  });

  it("falls back to free Cloudflare Workers AI FLUX.2 Klein 4B multipart before paid models when NVIDIA key is missing", async () => {
    const prevNv = process.env.NVIDIA_API_KEY;
    const prevGem = process.env.GEMINI_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    delete process.env.GEMINI_API_KEY;
    clearModelRegistryCache();

    const fakeRef = `data:image/jpeg;base64,${"/9j/" + "B".repeat(2000)}`;
    const fakeOut = "/9j/" + "A".repeat(18_000);
    const cfCalls: Array<{ model: string; hasMultipart: boolean }> = [];
    __setTestCloudflareBindings({
      AI: {
        async run(model, inputs) {
          cfCalls.push({ model, hasMultipart: Boolean(inputs && "multipart" in inputs) });
          return { image: fakeOut };
        },
      },
    });
    try {
      const kontext = MODEL_CATALOG.find((m) => m.slug === "flux-1-kontext-dev")!;
      const res = await generateImage(kontext, "Assassin's Creed Shadows live stream thumbnail", {
        referenceImages: [fakeRef],
        aspectRatio: "16:9",
      });
      expect(res.imageBase64).toBe(fakeOut);
      expect(res.modelUsed).toBe("@cf/black-forest-labs/flux-2-klein-4b");
      expect(cfCalls).toEqual([{ model: "@cf/black-forest-labs/flux-2-klein-4b", hasMultipart: true }]);
    } finally {
      __setTestCloudflareBindings(undefined);
      if (prevNv !== undefined) process.env.NVIDIA_API_KEY = prevNv;
      if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
      clearModelRegistryCache();
    }
  });

  it("ships all four creative studio templates with reference-image commands", () => {
    for (const id of [
      "thumbnail-image-studio",
      "instagram-reels-designer",
      "channel-banner-logo-studio",
      "product-ad-poster-studio",
    ]) {
      const tpl = findAgentTemplate(id);
      expect(Boolean(tpl)).toBe(true);
      expect(tpl?.imageModelSlug).toBe("flux-1-kontext-dev");
      expect(tpl?.commands?.some((c) => c.command === "remix")).toBe(true);
    }
    const studio = findAgentTemplate("thumbnail-image-studio")!;
    const cmds = (studio.commands ?? []).map((c) => c.command);
    for (const c of ["thumbnail", "remix", "logo", "poster", "banner", "reel"]) {
      expect(cmds).toContain(c);
    }
    expect(AGENT_TEMPLATES.length >= 24).toBe(true);
  });

  it("validates provider API key format and live active/invalid/quota status cleanly", async () => {
    expect(precheckKeyFormat("openai", "bad-key-123456789012")).toContain("sk-");
    expect(precheckKeyFormat("google", "bad-key-123456789012")).toContain("AIza");
    expect(precheckKeyFormat("openai", "sk-proj-1234567890abcdef")).toBe(null);
    expect(precheckKeyFormat("google", "AIzaSy1234567890abcdef")).toBe(null);

    const openaiProv = PROVIDER_CATALOG.find((p) => p.source === "openai")!;
    const googleProv = PROVIDER_CATALOG.find((p) => p.source === "google")!;
    const realFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        const h = (init?.headers ?? {}) as Record<string, string>;
        if (u.includes("generativelanguage.googleapis.com")) {
          if (h["x-goog-api-key"] === "AIzaSyValidKey1234567890") return Response.json({ models: [{ name: "models/gemini-nano-banana-2.1" }] });
          return new Response(JSON.stringify({ error: { message: "API key not valid." } }), { status: 400 });
        }
        if (u.includes("api.openai.com")) {
          if (h.authorization === "Bearer sk-valid-1234567890abcdef") return Response.json({ data: [{ id: "gpt-6-luna" }] });
          if (h.authorization === "Bearer sk-quota-1234567890abcdef") {
            return new Response(JSON.stringify({ error: { code: "insufficient_quota", message: "You exceeded your current quota." } }), { status: 429 });
          }
          return new Response(JSON.stringify({ error: { code: "invalid_api_key", message: "Incorrect API key provided." } }), { status: 401 });
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch;

      const gOk = await validateProviderApiKey(googleProv, "AIzaSyValidKey1234567890");
      expect(gOk.valid).toBe(true);
      expect(gOk.active).toBe(true);
      expect(gOk.status).toBe("valid");

      const gBad = await validateProviderApiKey(googleProv, "AIzaSyBrokenKey1234567890");
      expect(gBad.valid).toBe(false);
      expect(gBad.status).toBe("invalid");

      const oOk = await validateProviderApiKey(openaiProv, "sk-valid-1234567890abcdef");
      expect(oOk.valid).toBe(true);
      expect(oOk.status).toBe("valid");

      const oQuota = await validateProviderApiKey(openaiProv, "sk-quota-1234567890abcdef");
      expect(oQuota.valid).toBe(true);
      expect(oQuota.active).toBe(false);
      expect(oQuota.status).toBe("quota_exceeded");

      const oBad = await validateProviderApiKey(openaiProv, "sk-revoked-1234567890abcd");
      expect(oBad.valid).toBe(false);
      expect(oBad.status).toBe("invalid");

      // Invalid keys keep paid models locked even if a row is present.
      expect(isModelAvailable({ requiresUserKey: true, providerConfigured: true, providerKeyStatus: "invalid" })).toBe(false);
      expect(isModelAvailable({ requiresUserKey: true, providerConfigured: true, providerKeyStatus: "valid" })).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
