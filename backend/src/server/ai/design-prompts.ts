/**
 * Prompt composition for reference-photo image design (YouTube thumbnails, banners, posters, logos).
 * Pure functions so they run in tests and in the browser preview alike.
 */

export type DesignAspect = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
export const DESIGN_ASPECTS: DesignAspect[] = ["16:9", "1:1", "9:16", "4:3", "3:4"];

export const DESIGN_STYLES: Array<{ key: string; label: string; prompt: string }> = [
  { key: "epic", label: "Epic gaming", prompt: "epic cinematic gaming thumbnail, dramatic rim lighting, high contrast, saturated reds and oranges, dynamic depth and glow" },
  { key: "clean", label: "Clean & minimal", prompt: "clean minimal modern thumbnail, soft gradient background, lots of breathing room, crisp typography" },
  { key: "vlog", label: "Bright vlog", prompt: "bright energetic vlog thumbnail, warm colours, expressive face, playful shapes and bold outlines" },
  { key: "tech", label: "Tech neon", prompt: "futuristic tech thumbnail, neon cyan and purple glow, dark background, sleek HUD accents" },
];

/** Resolves "1", "epic" or a free-form style text into prompt wording. */
export function resolveDesignStyle(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  const n = Number(text);
  if (Number.isInteger(n) && n >= 1 && n <= DESIGN_STYLES.length) return DESIGN_STYLES[n - 1]!.prompt;
  const hit = DESIGN_STYLES.find((s) => s.key === text.toLowerCase() || s.label.toLowerCase() === text.toLowerCase());
  return hit ? hit.prompt : text.slice(0, 300);
}

export function designStyleMenu(): string {
  return DESIGN_STYLES.map((s, i) => `${i + 1}) ${s.label}`).join("\n");
}

/** Output size for models that take pixel dimensions (multiples of 64). */
export function aspectDimensions(aspect: DesignAspect): { width: number; height: number } {
  switch (aspect) {
    case "16:9": return { width: 1280, height: 704 };
    case "9:16": return { width: 704, height: 1280 };
    case "4:3": return { width: 1152, height: 896 };
    case "3:4": return { width: 896, height: 1152 };
    default: return { width: 1024, height: 1024 };
  }
}

/** OpenAI image size nearest to an aspect ratio. */
export function openAiSize(aspect: DesignAspect): "1024x1024" | "1536x1024" | "1024x1536" {
  if (aspect === "16:9" || aspect === "4:3") return "1536x1024";
  if (aspect === "9:16" || aspect === "3:4") return "1024x1536";
  return "1024x1024";
}

export interface DesignPromptInput {
  /** The command's instruction template; `{input}` is replaced by the person's idea. */
  template?: string;
  input: string;
  style?: string | null;
  aspect?: DesignAspect;
  /** Number of reference photos attached to the request. */
  referenceCount: number;
  /** Remix: the first reference is the previous result and `input` is the requested change. */
  remix?: boolean;
}

export const DESIGN_COMMANDS = new Set([
  "thumbnail",
  "banner",
  "poster",
  "reel",
  "story",
  "logo",
  "avatar",
  "ad",
  "product",
  "cover",
  "post",
]);

/** True when a command name maps to our creative design / thumbnail generator. */
export function isDesignCommandName(cmd: string | null | undefined): boolean {
  return Boolean(cmd && DESIGN_COMMANDS.has(cmd.toLowerCase()));
}

/** Picks the ideal aspect ratio for a Telegram design command (falling back to prompt keywords). */
export function aspectForCommand(cmd: string, prompt: string): DesignAspect {
  const c = cmd.toLowerCase();
  if (c === "thumbnail" || c === "banner") return "16:9";
  if (c === "reel" || c === "story") return "9:16";
  if (c === "poster") return "3:4";
  if (c === "logo" || c === "avatar" || c === "product" || c === "post") return "1:1";
  const p = prompt.toLowerCase();
  if (/\b(9:16|reel|reels|story|shorts|vertical|portrait)\b/.test(p)) return "9:16";
  if (/\b(3:4|poster|flyer)\b/.test(p)) return "3:4";
  if (/\b(16:9|thumbnail|youtube|banner|widescreen|landscape|live\s*stream)\b/.test(p)) return "16:9";
  return "1:1";
}

/** Default creative prompt wrapper for built-in Telegram design commands when no custom instruction is set. */
export function defaultTemplateForCommand(cmd: string): string {
  switch (cmd.toLowerCase()) {
    case "thumbnail":
      return "High-CTR YouTube thumbnail for {input}. Dramatic cinematic background artwork, bold eye-catching title typography, vivid rim lighting and contrast.";
    case "banner":
      return "Wide channel banner artwork for {input}. Clean centered safe zone for channel branding, rich themed background, crisp visual hierarchy.";
    case "poster":
      return "Bold high-impact promotional poster for {input}. Studio lighting, clean headline placement, vibrant print-ready composition.";
    case "reel":
    case "story":
      return "Vertical 9:16 Instagram Reels and YouTube Shorts cover for {input}. Bold centered hook text in the middle safe area, vibrant high-contrast visuals.";
    case "logo":
      return "Clean memorable vector-style logo and channel icon for {input}. Bold silhouette, balanced symmetry, crisp edges.";
    case "avatar":
      return "Expressive stylized profile avatar for {input}. Centered portrait, vibrant rim glow, clean circular-crop framing.";
    case "ad":
      return "High-converting commercial advertisement creative for {input}. Crisp hero focus, bold headline space, studio lighting.";
    case "product":
      return "Commercial studio product showcase for {input}. Clean reflections, soft professional lighting, premium e-commerce staging.";
    default:
      return "{input}";
  }
}

/** Natural-language caption detector for ChatGPT-style photo+message thumbnail/design or remix requests. */
export function detectNaturalDesignCommand(
  caption: string,
  opts: { isReplyToBotPhoto?: boolean; hasLastResult?: boolean; hasImageCommands?: boolean },
): { kind: "design" | "remix"; command: string } | null {
  const text = caption.trim().toLowerCase();
  if (!text) return null;
  if (
    (opts.isReplyToBotPhoto || opts.hasLastResult) &&
    /\b(use\s+(my\s+)?this\s+(image|photo|pic|face)|swap\s+(my\s+)?(face|photo|image)|put\s+me|replace\s+(the\s+)?(face|person|background)|remix|make\s+(the\s+)?(text|title|badge|logo)|change\s+(the\s+)?(text|title|background|color|colour|style|badge|font)|add\s+(a\s+)?(live|badge|text|title|glow|fire|logo))\b/i.test(text)
  ) {
    return { kind: "remix", command: "remix" };
  }
  if (/\b(youtube\s+)?thumb(nail)?\b/i.test(text)) return { kind: "design", command: "thumbnail" };
  if (/\b(channel\s+)?banner\b/i.test(text)) return { kind: "design", command: "banner" };
  if (/\b(reels?\s+cover|shorts?\s+cover|story\s+cover)\b/i.test(text)) return { kind: "design", command: "reel" };
  if (/\b(make|create|design|generate|want)\b.*\b(poster|flyer)\b/i.test(text)) return { kind: "design", command: "poster" };
  if (/\b(make|create|design|generate|want)\b.*\b(logo|avatar|channel\s+icon)\b/i.test(text)) return { kind: "design", command: "logo" };
  if (opts.hasImageCommands && /\b(make|create|design|generate|turn\s+this\s+into)\b.*\b(cover|ad|product\s+shot|artwork)\b/i.test(text)) {
    return { kind: "design", command: "poster" };
  }
  return null;
}

/** Builds the full instruction sent to the image model. */
export function buildDesignPrompt(o: DesignPromptInput): string {
  const aspect = o.aspect ?? "16:9";
  const idea = o.input.trim();
  const parts: string[] = [];

  if (o.remix) {
    parts.push(
      "Edit the attached image. Apply ONLY the requested change and keep everything else exactly as it is: the person's face and identity, the layout, the colours and the existing text unless the change says otherwise.",
      `Requested change: ${idea}.`,
    );
  } else {
    if (o.referenceCount > 0) {
      parts.push(
        o.referenceCount > 1
          ? "Use the attached reference images as the visual source: the first shows the person, the others are scene, game or product artwork to build the design around."
          : "Use the attached reference photo as the visual source.",
        "Keep the person's face, hairstyle, skin tone and identity exactly the same as in the photo. Do not beautify, age or alter the face. Place the person prominently on one side, well lit and sharp.",
      );
    }
    const tpl = (o.template ?? "").trim();
    parts.push(tpl ? (tpl.includes("{input}") ? tpl.split("{input}").join(idea) : `${tpl} ${idea}`) : idea);
    const style = resolveDesignStyle(o.style);
    if (style) parts.push(`Style: ${style}.`);
  }

  parts.push(
    `${aspect} composition with safe margins. Any text must be large, bold, high-contrast, perfectly spelled and easy to read at small sizes. No watermarks, no extra logos, no distorted hands or faces.`,
  );
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 2000);
}
