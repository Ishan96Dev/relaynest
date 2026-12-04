import "server-only";
import { z } from "zod";
import { Errors } from "@backend/lib/http/api";
import { agentCommandSchema, RESERVED_COMMANDS, toolsSchema, type AgentCommand } from "@backend/lib/validation/schemas";
import type { AuthContext } from "@backend/server/auth/context";
import { withAnalysisDirective } from "@backend/server/ai/analysis";
import { chat, rateLimit } from "@backend/server/ai/provider";
import { withUsageScope } from "@backend/server/ai/usage";
import { getDbFastChatModel } from "@backend/server/services/ai-models";

const ALLOWED_CATEGORIES = [
  "Finance & Markets",
  "Real Estate & Land",
  "Education",
  "Sports",
  "Gaming",
  "Design & Media",
  "Business & Ops",
  "Legal & Tax",
  "Shopping & Deals",
  "Lifestyle & Travel",
  "Community Manager",
  "Customer Support",
  "Sales Assistant",
  "FAQ Assistant",
  "Productivity",
  "Entertainment",
  "Other",
] as const;

const ALLOWED_LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Portuguese",
  "Hindi",
  "Arabic",
  "Japanese",
  "Chinese",
  "Russian",
] as const;

export const draftWithAiInput = z.object({
  prompt: z.string().trim().min(6, "Describe the bot you want in at least a few words.").max(1000),
});

export interface AiDraftedAgent {
  name: string;
  username: string;
  description: string;
  category: string;
  language: string;
  instructions: string;
  welcomeMessage: string;
  fallbackMessage: string;
  temperature: number;
  maxTokens: number;
  memoryTurns: number;
  tools: z.infer<typeof toolsSchema>;
  commands: AgentCommand[];
  modelSlug?: string;
  imageModelSlug?: string;
}

function makeSafeUsername(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_?bot$/, "")
    .slice(0, 27);
  const clean = base && /^[a-z]/.test(base) ? base : `relay_${base || "agent"}`;
  return `${clean}_bot`.slice(0, 32);
}

function sanitizeCommands(raw: unknown): AgentCommand[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentCommand[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const command = String(o.command ?? "")
      .trim()
      .toLowerCase()
      .replace(/^\//, "")
      .replace(/[^a-z0-9_]/g, "")
      .slice(0, 32);
    if (!command || !/^[a-z]/.test(command) || RESERVED_COMMANDS.includes(command) || seen.has(command)) continue;
    const description = String(o.description ?? "").trim().slice(0, 100);
    if (!description) continue;
    const kindRaw = String(o.kind ?? "chat").trim().toLowerCase();
    const kind = (["chat", "image", "describe", "search", "market", "brief"].includes(kindRaw) ? kindRaw : "chat") as AgentCommand["kind"];
    const instruction = String(o.instruction ?? "").trim().slice(0, 1000);
    const parsed = agentCommandSchema.safeParse({ command, description, kind, instruction });
    if (parsed.success) {
      seen.add(command);
      out.push(parsed.data);
    }
    if (out.length >= 8) break;
  }
  return out;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Deterministic fallback draft if the upstream chat model is momentarily busy. */
function fallbackDraft(prompt: string): AiDraftedAgent {
  const lower = prompt.toLowerCase();
  const isThumb = /\b(thumb|youtube|banner|poster|logo|reel|instagram|image|design|photo|cover|flyer)\b/.test(lower);
  const isMarket = /\b(stock|nse|bse|mse|nifty|sensex|crypto|forex|gold|trading|broker)\b/.test(lower);
  const isSearch = isMarket || /\b(news|research|exam|sport|score|land|real estate|travel|deal|price|live)\b/.test(lower);
  const name = isThumb ? "Creator Thumbnail Studio" : isMarket ? "Market Research Agent" : "Custom AI Assistant";
  const category = isThumb ? "Design & Media" : isMarket ? "Finance & Markets" : "Productivity";
  const baseInstructions = isThumb
    ? `You are a creative Telegram design assistant built for: ${prompt}.\n\n- Guide users to send a reference photo with /thumbnail, /banner, /poster, /reel, or /logo, or run /thumbnail alone for guided 3-step mode.\n- Remind users they can tweak any result with /remix <changes> or send another photo with "use my this image".\n- Suggest high-CTR titles, color contrasts, and bold short text (3-5 words max).`
    : `You are a helpful, accurate Telegram AI assistant created for: ${prompt}.\n\n- Give clear, structured, actionable answers.\n- Ask brief clarifying questions only when essential.\n- Cite live sources inline when searching the web.`;

  return {
    name,
    username: makeSafeUsername(name),
    description: `Telegram AI agent tailored for: ${prompt.slice(0, 240)}`,
    category,
    language: "English",
    instructions: isSearch ? withAnalysisDirective(baseInstructions, category) : baseInstructions,
    welcomeMessage: isThumb
      ? "Hi! Send a photo with /thumbnail <game or topic>, run /thumbnail alone for guided mode, or use /remix to tweak your last design!"
      : `Hi! I'm ${name}. Send me a message or try one of the slash commands from the menu!`,
    fallbackMessage: "Sorry, I couldn't process that right now. Please try again in a moment.",
    temperature: isThumb ? 0.65 : isMarket ? 0.25 : 0.5,
    maxTokens: isSearch ? 3072 : 1536,
    memoryTurns: 10,
    tools: toolsSchema.parse({
      datetime: true,
      mentionOnly: true,
      typing: true,
      matchLanguage: true,
      webSearch: true,
      autoSearch: isSearch,
      marketData: isMarket,
    }),
    commands: isThumb
      ? [
          { command: "thumbnail", description: "Create a 16:9 YouTube thumbnail from your photo", kind: "image", instruction: "High-CTR YouTube thumbnail for {input}, dramatic lighting, bold readable title, vibrant contrast" },
          { command: "remix", description: "Edit your last design or swap your photo", kind: "image", instruction: "{input}" },
          { command: "banner", description: "Design a 16:9 channel banner", kind: "image", instruction: "Wide channel banner for {input}, centered safe area, bold aesthetic" },
          { command: "poster", description: "Create a bold promotional poster", kind: "image", instruction: "Bold high-impact poster for {input}, studio lighting, crisp typography" },
          { command: "logo", description: "Design a clean channel or brand logo", kind: "image", instruction: "Clean memorable vector logo for {input}, bold silhouette, sharp edges" },
        ]
      : isMarket
        ? [
            { command: "stock", description: "Live NSE/BSE/MSE stock quote or full analysis", kind: "market", instruction: "Fetch live NSE/BSE/MSE prices and return single quote or detailed breakdown." },
            { command: "market", description: "NIFTY 50, SENSEX & market overview", kind: "market", instruction: "Live Indian market indices and top headlines." },
            { command: "brief", description: "Daily market intelligence briefing", kind: "brief", instruction: "" },
          ]
        : [
            { command: "search", description: "Search the web for live answers", kind: "search", instruction: "" },
          ],
    modelSlug: "nemotron-3-5-lightning-30b-a3b",
    ...(isThumb ? { imageModelSlug: "flux-1-kontext-dev" } : {}),
  };
}

/**
 * Generates a complete AI Agent draft (name, username, description, instructions, welcome/fallback,
 * tools, image model and Telegram slash commands) from a one-sentence description.
 */
export function draftAgentWithAi(ctx: AuthContext, prompt: string): Promise<AiDraftedAgent> {
  return withUsageScope({ workspaceId: ctx.workspaceId, userId: ctx.userId, origin: "agent" }, () => draftAgentWithAiInner(ctx, prompt));
}

async function draftAgentWithAiInner(ctx: AuthContext, rawPrompt: string): Promise<AiDraftedAgent> {
  rateLimit(`agent-draft:${ctx.userId}`, 15, 60_000);
  const prompt = rawPrompt.trim();
  if (prompt.length < 6) throw Errors.invalid("Describe the bot you want in at least a few words.");

  const model = await getDbFastChatModel();
  if (!model) return fallbackDraft(prompt);

  const system = `You design Telegram AI Agent bots for RelayNest. Given the owner's 1-sentence idea, output ONLY a single valid JSON object (no markdown, no explanation) matching this exact shape:
{
  "name": "Short catchy bot name (max 45 chars)",
  "username": "lowercase_snake_case_bot (5-32 chars, must end with _bot)",
  "description": "1-2 clear sentences for the Telegram profile (max 280 chars)",
  "category": "One of: ${ALLOWED_CATEGORIES.join(", ")}",
  "language": "One of: ${ALLOWED_LANGUAGES.join(", ")}",
  "instructions": "Detailed system instructions (role, workflow, formatting rules, guardrails; 200-1800 chars)",
  "welcomeMessage": "Friendly /start welcome listing 3-5 example prompts or slash commands",
  "fallbackMessage": "Polite short error fallback",
  "temperature": 0.4,
  "maxTokens": 2048,
  "memoryTurns": 10,
  "tools": {
    "datetime": true,
    "mentionOnly": true,
    "typing": true,
    "matchLanguage": true,
    "webSearch": true,
    "autoSearch": false,
    "marketData": false
  },
  "wantsReferenceImage": false,
  "commands": [
    { "command": "lowercase_name", "description": "Short Telegram menu text (max 90 chars)", "kind": "chat | image | describe | search | market | brief", "instruction": "Prompt template (use {input} for image commands)" }
  ]
}

Rules:
- Never include start, help, or reset in commands (they are built in).
- If the idea involves thumbnails, banners, posters, logos, Reels covers, product ads, or reference-photo editing:
  - Set "wantsReferenceImage": true and category "Design & Media".
  - Include practical "image" commands like thumbnail, remix, banner, poster, reel, or logo (with {input} templates) and mention one-shot photo+caption, guided mode, and /remix in welcomeMessage and instructions.
- If the idea involves live web research, prices, news, stocks, real estate, exams, sports, gaming, or travel:
  - Set "autoSearch": true (and "marketData": true for stocks/NSE/BSE/MSE/crypto/gold) and include helpful search/market/brief commands.
- Return 3 to 6 high-value commands tailored to the user's idea. Output ONLY valid JSON.`;

  try {
    const r = await chat(
      model,
      [
        { role: "system", content: system },
        { role: "user", content: `Create a Telegram AI bot for: ${prompt}` },
      ],
      { temperature: 0.45, maxTokens: 1600, thinking: false, timeoutMs: 18_000, allowFallback: true },
    );
    const obj = extractJsonObject(r.text);
    if (!obj) return fallbackDraft(prompt);

    const fb = fallbackDraft(prompt);
    const name = String(obj.name ?? fb.name).trim().slice(0, 50) || fb.name;
    const rawUser = String(obj.username ?? "").trim();
    const username = /^[A-Za-z][A-Za-z0-9_]{3,30}[Bb][Oo][Tt]$/.test(rawUser) ? rawUser : makeSafeUsername(name);
    const description = String(obj.description ?? fb.description).trim().slice(0, 300) || fb.description;
    const catRaw = String(obj.category ?? fb.category).trim();
    const category = (ALLOWED_CATEGORIES as readonly string[]).includes(catRaw) ? catRaw : fb.category;
    const langRaw = String(obj.language ?? "English").trim();
    const language = (ALLOWED_LANGUAGES as readonly string[]).includes(langRaw) ? langRaw : "English";

    const toolsParsed = toolsSchema.safeParse(obj.tools ?? fb.tools);
    const tools = toolsParsed.success ? toolsParsed.data : fb.tools;
    const commands = sanitizeCommands(obj.commands);
    const finalCommands = commands.length ? commands : fb.commands;

    let instructions = String(obj.instructions ?? fb.instructions).trim().slice(0, 6500);
    if (instructions.length < 20) instructions = fb.instructions;
    if (tools.autoSearch || tools.marketData) {
      instructions = withAnalysisDirective(instructions, category);
    }

    const wantsImg =
      Boolean(obj.wantsReferenceImage) ||
      finalCommands.some((c) => c.kind === "image") ||
      /\b(thumb|banner|poster|logo|reel|image|photo|design|cover)\b/i.test(prompt);

    const tempNum = Number(obj.temperature);
    const maxTokNum = Number(obj.maxTokens);
    const memNum = Number(obj.memoryTurns);

    return {
      name,
      username,
      description,
      category,
      language,
      instructions,
      welcomeMessage: String(obj.welcomeMessage ?? fb.welcomeMessage).trim().slice(0, 4000) || fb.welcomeMessage,
      fallbackMessage: String(obj.fallbackMessage ?? fb.fallbackMessage).trim().slice(0, 4000) || fb.fallbackMessage,
      temperature: Number.isFinite(tempNum) ? Math.min(1, Math.max(0, Math.round(tempNum * 20) / 20)) : fb.temperature,
      maxTokens: Number.isFinite(maxTokNum)
        ? Math.min(4096, Math.max(tools.autoSearch || tools.marketData ? 3072 : 512, Math.round(maxTokNum)))
        : fb.maxTokens,
      memoryTurns: Number.isFinite(memNum) ? Math.min(30, Math.max(0, Math.round(memNum))) : 10,
      tools,
      commands: finalCommands,
      modelSlug: "nemotron-3-5-lightning-30b-a3b",
      ...(wantsImg ? { imageModelSlug: "flux-1-kontext-dev" } : {}),
    };
  } catch {
    return fallbackDraft(prompt);
  }
}
