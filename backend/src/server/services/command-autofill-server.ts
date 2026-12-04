import "server-only";
import { ApiError } from "@backend/lib/http/api";
import type { AgentCommand } from "@backend/lib/validation/schemas";
import { getCommandAutoFill, type CommandQuickPrompt } from "@backend/server/ai/command-autofill";
import { analyzeImage, type RunnableModel } from "@backend/server/ai/provider";

export interface AutoFillCommandArgs {
  command: string;
  kind?: AgentCommand["kind"];
  description?: string;
  instruction?: string;
  /** Optional attached image as a `data:image/...;base64,...` URI. When present, the Vision LLM reads the image and generates a tailored prompt. */
  image?: string | null;
  /** Optional preferred multimodal model (e.g. Gemini 4 / 3.8 Flash or GPT-6 selected by the user/agent). */
  preferredModel?: RunnableModel | null;
}

export interface AutoFillCommandResult {
  command: string;
  label: string;
  prompt: string;
  quickPrompts: CommandQuickPrompt[];
  generatedFromImage: boolean;
  modelUsed?: string;
}

function cleanGeneratedPrompt(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/^```[\w]*\s*/i, "")
    .replace(/```$/i, "")
    .replace(/^(?:prompt|auto-?filled prompt|suggested prompt)\s*:\s*/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 8) return fallback;
  return cleaned.slice(0, 650);
}

/**
 * Generates an auto-filled prompt for any slash command:
 * - Without an image: returns the curated instant auto-fill prompt and 1-tap quick options.
 * - With an image: inspects the image via a Vision/OCR LLM (Gemini 4/3.8, GPT-6/5.6, or free Nemotron VL) and writes
 *   a tailored, ready-to-run prompt specifically for that command and image.
 */
export async function generateAutoFillPrompt(args: AutoFillCommandArgs): Promise<AutoFillCommandResult> {
  const spec = getCommandAutoFill(args.command, args.kind ?? "chat", args.instruction, args.description);

  if (!args.image) {
    return {
      command: spec.command,
      label: spec.label,
      prompt: spec.defaultPrompt,
      quickPrompts: spec.quickPrompts,
      generatedFromImage: false,
    };
  }

  const system = [
    "You are an expert AI prompt writer inside RelayNest.",
    `The user attached an image and chose the command /${spec.command} (${spec.label}).`,
    "Inspect the image carefully — subjects, exact visible text, numbers, logos, game/product titles, style, colors, and layout.",
    "Write ONE concise, high-impact, ready-to-execute prompt tailored specifically to this image and command.",
    "Rules: Output ONLY the prompt text itself (1 to 3 sentences, max 500 characters). No preamble, no markdown headings, no quotes around the prompt.",
  ].join("\n");

  const userTask = [
    spec.imagePromptTask,
    args.instruction?.trim() ? `Extra command guidance: ${args.instruction.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await analyzeImage(userTask, args.image, {
      system,
      maxTokens: 320,
      temperature: 0.3,
      timeoutMs: 18_000,
      preferredModel: args.preferredModel ?? null,
    });
    const prompt = cleanGeneratedPrompt(res.text, spec.defaultPrompt);
    return {
      command: spec.command,
      label: spec.label,
      prompt,
      quickPrompts: spec.quickPrompts,
      generatedFromImage: true,
      modelUsed: res.modelSlug ?? res.modelUsed,
    };
  } catch (err) {
    if (err instanceof ApiError && err.code === "PAID_SPEND_LIMIT_REACHED") throw err;
    return {
      command: spec.command,
      label: spec.label,
      prompt: spec.defaultPrompt,
      quickPrompts: spec.quickPrompts,
      generatedFromImage: false,
    };
  }
}
