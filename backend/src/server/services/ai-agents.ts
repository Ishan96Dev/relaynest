import "server-only";
import { z } from "zod";
import { Errors } from "@backend/lib/http/api";
import { createAdminClient } from "@backend/lib/supabase/admin";
import type { createAiAgentInput, knowledgeInput, testInput, updateAiAgentInput } from "@backend/lib/validation/schemas";
import { requireWrite, type AuthContext } from "@backend/server/auth/context";
import { buildCitationSources, buildSystemPrompt, parseCommands, parseTools, type AgentCommand, type AgentConfig, type AgentTools, type KnowledgeItem } from "@backend/server/ai/agent";
import type { CitationSource } from "@backend/server/ai/citations";
import { canPowerAgent, type ModelSource } from "@backend/server/ai/model-catalog";
import { aspectForCommand, defaultTemplateForCommand, isDesignCommandName } from "@backend/server/ai/design-prompts";
import { commandTask, imagePrompt, parseCommandText, usageText } from "@backend/server/ai/commands";
import { chat, generateImage, rateLimit, type ChatMessage } from "@backend/server/ai/provider";
import { withUsageScope } from "@backend/server/ai/usage";
import { buildWebSearchSystemContext, webSearchToCitations, type WebMediaPayload } from "@backend/server/ai/web-search-types";
import type { AgenticPayload } from "@backend/server/ai/market-data-types";
import { parseSearchProviderPrefix, searchOpenWeb } from "@backend/server/search/web-search";
import { runAgenticTools } from "@backend/server/services/agentic-runner";
import { getDbDefaultImageModel } from "@backend/server/services/ai-models";
import { recordBotHistory } from "@backend/server/services/bot-history";
import { retrieveForBot } from "@backend/server/services/knowledge-retrieval";
import { activateBot, createBot, deactivateBot, deleteBot, loadToken, updateBotDetails } from "@backend/server/services/bots";
import { syncAgentCommandsToBotCommands } from "@backend/server/repositories/commands";
import { assertBotLimit, assertExecutionLimit } from "@backend/server/billing/entitlements";
import { notify } from "@backend/server/notifications";
import { getMe, setMyCommands } from "@backend/server/telegram/client";

export type AgentStatus = "draft" | "active" | "inactive" | "error";

export interface AiAgentDto {
  id: string;
  name: string;
  username: string;
  description: string;
  avatarPath: string | null;
  referenceImagePath: string | null;
  language: string;
  category: string;
  modelSlug: string | null;
  modelName: string | null;
  imageModelSlug: string | null;
  imageModelName: string | null;
  commands: AgentCommand[];
  instructions: string;
  welcomeMessage: string | null;
  fallbackMessage: string | null;
  temperature: number;
  maxTokens: number;
  memoryTurns: number;
  tools: AgentTools;
  botId: string | null;
  status: AgentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeDto { id: string; title: string; content: string; createdAt: string }

export type CreateAiAgentInput = z.infer<typeof createAiAgentInput>;
export type UpdateAiAgentInput = z.infer<typeof updateAiAgentInput>;

const AGENT_REF_BUCKET = "agent-references";
const MAX_REF_BYTES = 5 * 1024 * 1024;
const COLUMNS_BASE =
  "id, name, username, description, avatar_path, language, category, instructions, welcome_message, fallback_message, temperature, max_tokens, memory_turns, tools, bot_id, status, created_at, updated_at, ai_models!ai_agents_model_id_fkey(slug, name, source, api_model_id, model_type, is_thinking, is_active, fallback_model_slug, endpoint_path), commands, image_model:ai_models!ai_agents_image_model_id_fkey(slug, name, source, api_model_id, model_type, is_thinking, is_active, fallback_model_slug, endpoint_path)";
const COLUMNS = `reference_image_path, ${COLUMNS_BASE}`;

type Row = Record<string, unknown>;
type ModelJoin = {
  slug: string;
  name: string;
  source: ModelSource;
  api_model_id: string;
  model_type: string;
  is_thinking: boolean;
  is_active?: boolean;
  fallback_model_slug?: string | null;
  endpoint_path?: string | null;
};

const joinOne = (m: unknown): ModelJoin | null => (Array.isArray(m) ? (m[0] as ModelJoin | undefined) ?? null : (m as ModelJoin | null)) ?? null;

export function toAgentDto(r: Row): AiAgentDto {
  const model = joinOne(r.ai_models);
  return {
    id: r.id as string,
    name: r.name as string,
    username: r.username as string,
    description: r.description as string,
    avatarPath: (r.avatar_path as string | null) ?? null,
    referenceImagePath: (r.reference_image_path as string | null) ?? null,
    language: r.language as string,
    category: r.category as string,
    modelSlug: model?.slug ?? null,
    modelName: model?.name ?? null,
    imageModelSlug: joinOne(r.image_model)?.slug ?? null,
    imageModelName: joinOne(r.image_model)?.name ?? null,
    commands: parseCommands(r.commands),
    instructions: (r.instructions as string) ?? "",
    welcomeMessage: (r.welcome_message as string | null) ?? null,
    fallbackMessage: (r.fallback_message as string | null) ?? null,
    temperature: Number(r.temperature ?? 0.5),
    maxTokens: Number(r.max_tokens ?? 1024),
    memoryTurns: Number(r.memory_turns ?? 10),
    tools: parseTools(r.tools),
    botId: (r.bot_id as string | null) ?? null,
    status: r.status as AgentStatus,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

/** Maps a DB row (with its joined model) to the runtime configuration. Shared with the Telegram webhook. */
export function toAgentConfig(r: Row, workspaceId: string): AgentConfig {
  const dto = toAgentDto(r);
  const model = joinOne(r.ai_models);
  const image = joinOne(r.image_model);
  return {
    id: dto.id, workspaceId, name: dto.name, description: dto.description, category: dto.category, language: dto.language,
    instructions: dto.instructions, welcomeMessage: dto.welcomeMessage, fallbackMessage: dto.fallbackMessage, temperature: dto.temperature,
    maxTokens: dto.maxTokens, memoryTurns: dto.memoryTurns, tools: dto.tools,
    referenceImagePath: dto.referenceImagePath,
    model: model
      ? {
          slug: model.slug,
          source: model.source,
          apiModelId: model.api_model_id,
          isThinking: model.is_thinking,
          isActive: model.is_active,
          fallbackModelSlug: model.fallback_model_slug,
          endpointPath: model.endpoint_path,
        }
      : null,
    imageModel: image
      ? {
          slug: image.slug,
          source: image.source,
          apiModelId: image.api_model_id,
          isActive: image.is_active,
          fallbackModelSlug: image.fallback_model_slug,
          endpointPath: image.endpoint_path,
        }
      : null,
    commands: dto.commands,
  };
}

export const AGENT_COLUMNS = COLUMNS;
export const AGENT_COLUMNS_LEGACY = COLUMNS_BASE;

/** Downloads the agent's saved default reference photo from private Supabase Storage as a data URI (or null). */
export async function loadAgentReferenceDataUri(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  try {
    const dl = await createAdminClient().storage.from(AGENT_REF_BUCKET).download(path);
    if (dl.error || !dl.data) return null;
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_REF_BYTES) return null;
    const mime =
      bytes[0] === 0x89 && bytes[1] === 0x50
        ? "image/png"
        : bytes[0] === 0x52 && bytes[1] === 0x49
          ? "image/webp"
          : "image/jpeg";
    return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

/** Returns a short-lived signed preview URL for the agent's default reference photo, if one is uploaded. */
export async function getAgentReferenceImageUrl(ctx: AuthContext, agentId: string): Promise<{ url: string | null; path: string | null }> {
  const row = await loadRow(ctx, agentId);
  const path = (row.reference_image_path as string | null) ?? null;
  if (!path) return { url: null, path: null };
  const { data } = await createAdminClient().storage.from(AGENT_REF_BUCKET).createSignedUrl(path, 3600);
  return { url: data?.signedUrl ?? null, path };
}

/** Uploads or replaces the agent's default reference photo (face / channel logo) in private Supabase Storage. */
export async function uploadAgentReferenceImage(
  ctx: AuthContext,
  agentId: string,
  file: File,
): Promise<{ path: string; url: string | null }> {
  requireWrite(ctx);
  const existing = await loadRow(ctx, agentId);
  const mime = file.type.toLowerCase();
  if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) {
    throw Errors.invalid("Upload a PNG, JPG, or WebP reference photo.");
  }
  if (file.size <= 0 || file.size > MAX_REF_BYTES) {
    throw Errors.invalid("Reference photo must be under 5 MB.");
  }
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const path = `${ctx.workspaceId}/${agentId}/ref-${Date.now()}.${ext}`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const admin = createAdminClient();
  const up = await admin.storage.from(AGENT_REF_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
  if (up.error) throw new Error("Failed to store reference photo");

  const { error } = await admin.from("ai_agents").update({ reference_image_path: path }).eq("id", agentId).eq("workspace_id", ctx.workspaceId);
  if (error) {
    await admin.storage.from(AGENT_REF_BUCKET).remove([path]).catch(() => undefined);
    throw new Error("Failed to save reference photo on agent");
  }
  const prev = existing.reference_image_path as string | null;
  if (prev && prev !== path) {
    await admin.storage.from(AGENT_REF_BUCKET).remove([prev]).catch(() => undefined);
  }
  const { data: signed } = await admin.storage.from(AGENT_REF_BUCKET).createSignedUrl(path, 3600);
  return { path, url: signed?.signedUrl ?? null };
}

/** Removes the agent's default reference photo from storage and clears `reference_image_path`. */
export async function removeAgentReferenceImage(ctx: AuthContext, agentId: string): Promise<void> {
  requireWrite(ctx);
  const existing = await loadRow(ctx, agentId);
  const prev = existing.reference_image_path as string | null;
  const admin = createAdminClient();
  await admin.from("ai_agents").update({ reference_image_path: null }).eq("id", agentId).eq("workspace_id", ctx.workspaceId);
  if (prev) await admin.storage.from(AGENT_REF_BUCKET).remove([prev]).catch(() => undefined);
}

export async function listAiAgents(ctx: AuthContext): Promise<AiAgentDto[]> {
  let { data, error } = await ctx.supabase.from("ai_agents").select(COLUMNS).eq("workspace_id", ctx.workspaceId).order("updated_at", { ascending: false }).limit(100);
  if (error?.code === "42703") {
    const legacy = await ctx.supabase.from("ai_agents").select(COLUMNS_BASE).eq("workspace_id", ctx.workspaceId).order("updated_at", { ascending: false }).limit(100);
    data = legacy.data as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error("Failed to list AI agents");
  return (data ?? []).map(toAgentDto);
}

async function loadRow(ctx: AuthContext, id: string): Promise<Row> {
  let { data, error } = await ctx.supabase.from("ai_agents").select(COLUMNS).eq("id", id).eq("workspace_id", ctx.workspaceId).maybeSingle();
  if (error?.code === "42703") {
    const legacy = await ctx.supabase.from("ai_agents").select(COLUMNS_BASE).eq("id", id).eq("workspace_id", ctx.workspaceId).maybeSingle();
    data = legacy.data as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error("Failed to load the AI agent");
  if (!data) throw Errors.notFound("AI agent");
  return data;
}

export async function getAiAgent(ctx: AuthContext, id: string): Promise<AiAgentDto> {
  return toAgentDto(await loadRow(ctx, id));
}

/** Loads the AI Agent linked to a Telegram bot (if any). */
export async function getAiAgentByBotId(ctx: AuthContext, botId: string): Promise<AiAgentDto | null> {
  const { data, error } = await ctx.supabase
    .from("ai_agents")
    .select(COLUMNS)
    .eq("bot_id", botId)
    .eq("workspace_id", ctx.workspaceId)
    .maybeSingle();
  if (error || !data) return null;
  return toAgentDto(data);
}

export async function listKnowledge(ctx: AuthContext, agentId: string): Promise<KnowledgeDto[]> {
  const { data, error } = await ctx.supabase.from("ai_agent_knowledge").select("id, title, content, created_at").eq("agent_id", agentId).eq("workspace_id", ctx.workspaceId).order("created_at");
  if (error) throw new Error("Failed to load knowledge");
  return (data ?? []).map((k) => ({ id: k.id as string, title: k.title as string, content: k.content as string, createdAt: k.created_at as string }));
}

/** Resolves a model slug to its id, rejecting models that cannot power a chat agent. */
async function resolveModelId(ctx: AuthContext, slug: string): Promise<string> {
  const { data } = await ctx.supabase.from("ai_models").select("id, slug, model_type").eq("slug", slug).maybeSingle();
  if (!data) throw Errors.invalid("The selected model does not exist.");
  if (!canPowerAgent({ slug: data.slug as string, modelType: data.model_type as never })) throw Errors.invalid("This model cannot power a chat agent. Choose a chat or multimodal language model.");
  return data.id as string;
}

/** Resolves an image model slug to its id, rejecting models that cannot generate images. */
async function resolveImageModelId(ctx: AuthContext, slug: string): Promise<string> {
  const { data } = await ctx.supabase.from("ai_models").select("id, model_type").eq("slug", slug).maybeSingle();
  if (!data) throw Errors.invalid("The selected image model does not exist.");
  if (data.model_type !== "image_generation") throw Errors.invalid("Choose an image generation model for image commands.");
  return data.id as string;
}

function checkAvatar(ctx: AuthContext, path: string | null | undefined) {
  // Accept uploads in the caller's own folder or synced Telegram photos stored under bots/.
  if (path && !path.startsWith(`${ctx.userId}/`) && !path.startsWith("bots/")) {
    throw Errors.invalid("The avatar must be uploaded from your own account.");
  }
}

export async function createAiAgent(
  ctx: AuthContext,
  input: CreateAiAgentInput,
  opts?: { skipNotify?: boolean },
): Promise<AiAgentDto> {
  requireWrite(ctx);
  await assertBotLimit(ctx.workspaceId);
  checkAvatar(ctx, input.avatarPath);
  const modelId = input.modelSlug ? await resolveModelId(ctx, input.modelSlug) : null;
  const { data, error } = await ctx.supabase
    .from("ai_agents")
    .insert({
      workspace_id: ctx.workspaceId, name: input.name, username: input.username, description: input.description, avatar_path: input.avatarPath ?? null,
      language: input.language, category: input.category, model_id: modelId, created_by: ctx.userId,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") throw Errors.conflict("An AI agent with this username already exists in the workspace.");
    throw new Error("Failed to save the AI agent");
  }
  const dto = toAgentDto(data);
  if (!opts?.skipNotify) {
    await notify({
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      kind: "agent_created",
      title: `AI Agent created: ${dto.name}`,
      body: `@${dto.username} draft saved. Connect a Telegram token and pick a model to go live.`,
      actionUrl: `/ai/agents/${dto.id}`,
    });
  }
  return dto;
}

/** Computes which field groups genuinely changed relative to the persisted agent row. */
export function diffAiAgentUpdate(
  existing: AiAgentDto,
  patch: Omit<UpdateAiAgentInput, "silent" | "notifySummary">,
): {
  botFieldsChanged: boolean;
  commandsOrToolsChanged: boolean;
  commandMirrorChanged: boolean;
  anyChanged: boolean;
  changedBotFields: { name: boolean; description: boolean; avatar: boolean; responses: boolean };
} {
  const norm = (v: string | null | undefined) => (v ?? "").trim();
  const nameChanged = patch.name !== undefined && patch.name !== existing.name;
  const usernameChanged = patch.username !== undefined && patch.username !== existing.username;
  const descChanged = patch.description !== undefined && patch.description !== existing.description;
  const avatarChanged = patch.avatarPath !== undefined && patch.avatarPath !== existing.avatarPath;
  const langChanged = patch.language !== undefined && patch.language !== existing.language;
  const catChanged = patch.category !== undefined && patch.category !== existing.category;
  const welcomeChanged = patch.welcomeMessage !== undefined && norm(patch.welcomeMessage) !== norm(existing.welcomeMessage);
  const fallbackChanged = patch.fallbackMessage !== undefined && norm(patch.fallbackMessage) !== norm(existing.fallbackMessage);
  const modelChanged = patch.modelSlug !== undefined && (patch.modelSlug ?? null) !== existing.modelSlug;
  const imageModelChanged = patch.imageModelSlug !== undefined && (patch.imageModelSlug ?? null) !== existing.imageModelSlug;
  const instructionsChanged = patch.instructions !== undefined && patch.instructions !== existing.instructions;
  const tempChanged = patch.temperature !== undefined && Number(patch.temperature) !== Number(existing.temperature);
  const maxTokensChanged = patch.maxTokens !== undefined && patch.maxTokens !== existing.maxTokens;
  const memoryChanged = patch.memoryTurns !== undefined && patch.memoryTurns !== existing.memoryTurns;
  const toolsChanged = patch.tools !== undefined && JSON.stringify(patch.tools) !== JSON.stringify(existing.tools);
  const commandsChanged = patch.commands !== undefined && JSON.stringify(patch.commands) !== JSON.stringify(existing.commands);

  const botFieldsChanged = nameChanged || descChanged || catChanged || avatarChanged || welcomeChanged || fallbackChanged;
  const commandsOrToolsChanged = commandsChanged || toolsChanged;
  const commandMirrorChanged = commandsOrToolsChanged || welcomeChanged || descChanged || nameChanged;
  const anyChanged =
    botFieldsChanged ||
    usernameChanged ||
    langChanged ||
    modelChanged ||
    imageModelChanged ||
    instructionsChanged ||
    tempChanged ||
    maxTokensChanged ||
    memoryChanged ||
    commandsOrToolsChanged;

  return {
    botFieldsChanged,
    commandsOrToolsChanged,
    commandMirrorChanged,
    anyChanged,
    changedBotFields: {
      name: nameChanged,
      description: descChanged,
      avatar: avatarChanged,
      responses: welcomeChanged || fallbackChanged,
    },
  };
}

export async function updateAiAgent(
  ctx: AuthContext,
  id: string,
  patch: UpdateAiAgentInput,
  opts?: { skipNotify?: boolean },
): Promise<AiAgentDto> {
  requireWrite(ctx);
  const existing = toAgentDto(await loadRow(ctx, id));
  const { silent, notifySummary, ...fields } = patch;
  const skipNotify = Boolean(silent || opts?.skipNotify);
  checkAvatar(ctx, fields.avatarPath);

  const diff = diffAiAgentUpdate(existing, fields);
  const update: Record<string, unknown> = {};
  if (fields.name !== undefined) update.name = fields.name;
  if (fields.username !== undefined) update.username = fields.username;
  if (fields.description !== undefined) update.description = fields.description;
  if (fields.avatarPath !== undefined) update.avatar_path = fields.avatarPath;
  if (fields.language !== undefined) update.language = fields.language;
  if (fields.category !== undefined) update.category = fields.category;
  if (fields.modelSlug !== undefined) update.model_id = fields.modelSlug ? await resolveModelId(ctx, fields.modelSlug) : null;
  if (fields.imageModelSlug !== undefined) update.image_model_id = fields.imageModelSlug ? await resolveImageModelId(ctx, fields.imageModelSlug) : null;
  if (fields.commands !== undefined) update.commands = fields.commands;
  if (fields.instructions !== undefined) update.instructions = fields.instructions;
  if (fields.welcomeMessage !== undefined) update.welcome_message = fields.welcomeMessage || null;
  if (fields.fallbackMessage !== undefined) update.fallback_message = fields.fallbackMessage || null;
  if (fields.temperature !== undefined) update.temperature = fields.temperature;
  if (fields.maxTokens !== undefined) update.max_tokens = fields.maxTokens;
  if (fields.memoryTurns !== undefined) update.memory_turns = fields.memoryTurns;
  if (fields.tools !== undefined) update.tools = fields.tools;

  const { data, error } = await ctx.supabase.from("ai_agents").update(update).eq("id", id).eq("workspace_id", ctx.workspaceId).select(COLUMNS).single();
  if (error) {
    if (error.code === "23505") throw Errors.conflict("An AI agent with this username already exists in the workspace.");
    throw new Error("Failed to update the AI agent");
  }
  // Keep the linked bot (Supabase row, bot_responses, and Telegram profile) silently in sync when shared fields changed.
  if (data.bot_id && diff.botFieldsChanged) {
    await updateBotDetails(
      ctx,
      data.bot_id as string,
      {
        ...(fields.name !== undefined && { name: fields.name }),
        ...(fields.description !== undefined && { description: fields.description }),
        ...(fields.category !== undefined && { category: fields.category }),
        ...(fields.avatarPath !== undefined && { avatarPath: fields.avatarPath }),
        ...(fields.welcomeMessage !== undefined && { welcomeMessage: fields.welcomeMessage ?? "" }),
        ...(fields.fallbackMessage !== undefined && { defaultResponse: fields.fallbackMessage ?? "" }),
      },
      {
        skipNotify: true,
        skipAgentSync: true,
        skipHistory: true,
        forceTelegramSync: {
          name: diff.changedBotFields.name,
          description: diff.changedBotFields.description,
          photo: diff.changedBotFields.avatar,
        },
        forceResponsesSync: diff.changedBotFields.responses,
      },
    ).catch((e) => console.error("[ai-agents] bot sync failed:", e instanceof Error ? e.message : e));
  }
  // Mirror AI agent commands into `public.bot_commands` so Bot Configuration -> Commands always stays in sync.
  if (data.bot_id && diff.commandMirrorChanged) {
    await syncAgentCommandsToBotCommands(ctx.workspaceId, data.bot_id as string, {
      name: data.name as string,
      description: data.description as string,
      welcomeMessage: (data.welcome_message as string | null) ?? null,
      commands: parseCommands(data.commands),
      tools: parseTools(data.tools),
    }).catch((e) => console.error("[ai-agents] bot_commands sync failed:", e instanceof Error ? e.message : e));
  }
  // The command menu in Telegram follows the saved commands while the agent is live (best effort).
  if (diff.commandsOrToolsChanged && data.status === "active" && data.bot_id) {
    await syncTelegramCommands(ctx.workspaceId, data.bot_id as string, parseCommands(data.commands), parseTools(data.tools)).catch(() => undefined);
  }
  const dto = toAgentDto(data);
  if (!skipNotify && (diff.anyChanged || notifySummary)) {
    const admin = createAdminClient();
    await Promise.allSettled([
      admin.from("activity_logs").insert({
        workspace_id: ctx.workspaceId,
        actor_id: ctx.userId,
        action: "agent.updated",
        detail: `@${dto.username}`,
      }),
      ...(dto.botId
        ? [
            recordBotHistory({
              workspaceId: ctx.workspaceId,
              botId: dto.botId,
              botName: dto.name,
              username: dto.username,
              event: "updated",
              category: dto.category,
              description: dto.description,
              commands: dto.commands.map((c) => `/${c.command}`),
              welcomeMessage: dto.welcomeMessage,
              defaultResponse: dto.fallbackMessage,
              modelName: dto.modelName,
              actorId: ctx.userId,
              actorEmail: ctx.email,
              botCreatedAt: dto.createdAt,
            }),
          ]
        : []),
      notify({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        kind: "agent_updated",
        title: `AI Agent updated: ${dto.name}`,
        body: "Model, prompt, commands, or profile settings were saved.",
        actionUrl: `/ai/agents/${dto.id}`,
        dedupeHours: 0.02,
        dedupeByTitle: true,
      }),
    ]);
  }
  return dto;
}

/** Publishes the built-in, AI agent, and any custom static bot_commands as the bot's menu in Telegram. */
export async function syncTelegramCommands(workspaceId: string, botId: string, commands: AgentCommand[], tools?: AgentTools): Promise<void> {
  const token = await loadToken(botId, workspaceId);
  const existingNames = new Set(commands.map((c) => c.command));
  const extras: Array<{ command: string; description: string }> = [];
  if (tools?.marketData && !existingNames.has("stock")) {
    extras.push({ command: "stock", description: "Live NSE, BSE & MSE stock quote or detailed info" });
  }
  if (tools?.marketData && !existingNames.has("market")) {
    extras.push({ command: "market", description: "Today's NIFTY 50, SENSEX & Indian market overview" });
  }
  if ((tools?.autoSearch || tools?.marketData) && !existingNames.has("brief")) {
    extras.push({ command: "brief", description: "Run an on-demand live intelligence briefing" });
  }
  if (!existingNames.has("search") && tools?.webSearch !== false) {
    extras.push({ command: "search", description: "Search the web with details, images & videos" });
  }
  if (commands.some((c) => c.kind === "image")) {
    if (!existingNames.has("thumbnail")) {
      extras.push({ command: "thumbnail", description: "Create a 16:9 thumbnail (send photo or guided mode)" });
    }
    if (!existingNames.has("remix")) {
      extras.push({ command: "remix", description: "Tweak or swap photo on your last generated design" });
    }
  }
  const base = [
    { command: "start", description: "Start the conversation" },
    { command: "help", description: "How to use this bot" },
    { command: "reset", description: "Clear our conversation" },
    ...extras,
    ...commands.map((c) => ({ command: c.command, description: c.description.slice(0, 256) })),
  ];
  const seen = new Set(base.map((c) => c.command));
  const { data: customRows } = await createAdminClient()
    .from("bot_commands")
    .select("command, description, response_config")
    .eq("bot_id", botId)
    .eq("workspace_id", workspaceId)
    .eq("response_type", "text")
    .eq("enabled", true);
  for (const r of customRows ?? []) {
    const cmd = String(r.command).toLowerCase();
    if (seen.has(cmd)) continue;
    seen.add(cmd);
    const text = ((r.response_config as { text?: string } | null)?.text ?? "").trim();
    base.push({ command: cmd, description: ((r.description as string | null)?.trim() || text || "Run command").slice(0, 256) });
  }
  await setMyCommands(token, base.slice(0, 100));
}

export async function deleteAiAgent(ctx: AuthContext, id: string): Promise<void> {
  requireWrite(ctx);
  const agent = await loadRow(ctx, id);
  const { error } = await ctx.supabase.from("ai_agents").delete().eq("id", id).eq("workspace_id", ctx.workspaceId);
  if (error) throw new Error("Failed to delete the AI agent");
  // The Telegram bot only exists for this agent, so remove it (and its webhook) too.
  if (agent.bot_id) await deleteBot(ctx, agent.bot_id as string, { skipNotify: true }).catch(() => undefined);
  await notify({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    kind: "agent_deleted",
    title: `AI Agent deleted: ${agent.name as string}`,
    body: "The AI agent and its linked Telegram configuration were removed.",
  });
}

export async function addKnowledge(ctx: AuthContext, agentId: string, input: z.infer<typeof knowledgeInput>): Promise<KnowledgeDto> {
  requireWrite(ctx);
  await loadRow(ctx, agentId);
  const { data, error } = await ctx.supabase.from("ai_agent_knowledge").insert({ workspace_id: ctx.workspaceId, agent_id: agentId, title: input.title, content: input.content }).select("id, title, content, created_at").single();
  if (error) throw new Error("Failed to save the knowledge source");
  return { id: data.id as string, title: data.title as string, content: data.content as string, createdAt: data.created_at as string };
}

export async function deleteKnowledge(ctx: AuthContext, agentId: string, knowledgeId: string): Promise<void> {
  requireWrite(ctx);
  const { error } = await ctx.supabase.from("ai_agent_knowledge").delete().eq("id", knowledgeId).eq("agent_id", agentId).eq("workspace_id", ctx.workspaceId);
  if (error) throw new Error("Failed to delete the knowledge source");
}

/** Creates the Telegram bot for the agent from a BotFather token and links the two. */
export async function connectTelegram(ctx: AuthContext, id: string, token: string): Promise<AiAgentDto> {
  requireWrite(ctx);
  const row = await loadRow(ctx, id);
  if (row.bot_id) throw Errors.conflict("This agent is already connected to a Telegram bot.");
  const a = toAgentDto(row);
  const bot = await createBot(
    ctx,
    {
      name: a.name, description: a.description, category: a.category, token,
      welcomeMessage: a.welcomeMessage ?? undefined, defaultResponse: a.fallbackMessage ?? undefined,
    },
    { skipNotify: true },
  );
  const { data, error } = await ctx.supabase
    .from("ai_agents")
    .update({
      bot_id: bot.id,
      ...(bot.username ? { username: bot.username } : {}),
      ...(!a.avatarPath && bot.avatarPath ? { avatar_path: bot.avatarPath } : {}),
      status: "inactive",
    })
    .eq("id", id)
    .eq("workspace_id", ctx.workspaceId)
    .select(COLUMNS)
    .single();
  if (error) {
    await deleteBot(ctx, bot.id, { skipNotify: true }).catch(() => undefined);
    if (error.code === "23505") throw Errors.conflict("Another AI agent in this workspace already uses this Telegram bot.");
    throw new Error("Failed to link the Telegram bot");
  }
  const dto = toAgentDto(data);
  await syncAgentCommandsToBotCommands(ctx.workspaceId, bot.id, {
    name: dto.name,
    description: dto.description,
    welcomeMessage: dto.welcomeMessage,
    commands: dto.commands,
    tools: dto.tools,
  }).catch(() => undefined);
  await notify({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    kind: "agent_connected",
    title: `AI Agent connected: ${dto.name}`,
    body: `@${dto.username} is linked to Telegram and ready for model setup.`,
    emailKey: "botConnected",
    actionUrl: `/ai/agents/${dto.id}`,
  });
  return dto;
}

/**
 * Telegram-first onboarding: the BotFather token is the first step. Its name, username and photo become the agent's
 * starting identity, so the next wizard step only has to refine them.
 */
export async function createAgentFromToken(ctx: AuthContext, token: string): Promise<AiAgentDto> {
  requireWrite(ctx);
  await assertBotLimit(ctx.workspaceId);
  const me = await getMe(token);
  if (!me.username) throw Errors.invalid("This Telegram bot has no username yet. Finish creating it in @BotFather first.");
  const agent = await createAiAgent(
    ctx,
    {
      name: (me.firstName || me.username).slice(0, 50), username: me.username, description: "An AI assistant on Telegram.",
      avatarPath: null, language: "English", category: "Community Manager", modelSlug: null,
    } as CreateAiAgentInput,
    { skipNotify: true },
  );
  try {
    return await connectTelegram(ctx, agent.id, token);
  } catch (e) {
    await ctx.supabase.from("ai_agents").delete().eq("id", agent.id).eq("workspace_id", ctx.workspaceId);
    throw e;
  }
}

/** Registers the Telegram webhook and starts answering messages. */
export async function activateAiAgent(ctx: AuthContext, id: string): Promise<AiAgentDto> {
  requireWrite(ctx);
  const row = await loadRow(ctx, id);
  const a = toAgentDto(row);
  if (!a.botId) throw Errors.invalid("Connect a Telegram bot first.");
  if (!a.modelSlug) throw Errors.invalid("Choose a model for this agent first.");
  await activateBot(ctx, a.botId, { skipNotify: true, skipAgentSync: true });
  await syncAgentCommandsToBotCommands(ctx.workspaceId, a.botId, {
    name: a.name,
    description: a.description,
    welcomeMessage: a.welcomeMessage,
    commands: a.commands,
    tools: a.tools,
  }).catch(() => undefined);
  await syncTelegramCommands(ctx.workspaceId, a.botId, a.commands, a.tools).catch(() => undefined);
  const { data, error } = await ctx.supabase.from("ai_agents").update({ status: "active" }).eq("id", id).eq("workspace_id", ctx.workspaceId).select(COLUMNS).single();
  if (error) throw new Error("Failed to activate the AI agent");
  const dto = toAgentDto(data);
  await notify({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    kind: "agent_activated",
    title: `AI Agent live: ${dto.name}`,
    body: `@${dto.username} is online and replying with ${dto.modelName ?? dto.modelSlug}.`,
    actionUrl: `/ai/agents/${dto.id}`,
  });
  return dto;
}

export async function deactivateAiAgent(ctx: AuthContext, id: string): Promise<AiAgentDto> {
  requireWrite(ctx);
  const a = toAgentDto(await loadRow(ctx, id));
  if (a.botId) await deactivateBot(ctx, a.botId, { skipNotify: true, skipAgentSync: true });
  const { data, error } = await ctx.supabase.from("ai_agents").update({ status: a.botId ? "inactive" : "draft" }).eq("id", id).eq("workspace_id", ctx.workspaceId).select(COLUMNS).single();
  if (error) throw new Error("Failed to deactivate the AI agent");
  const dto = toAgentDto(data);
  await notify({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    kind: "agent_deactivated",
    title: `AI Agent paused: ${dto.name}`,
    body: `@${dto.username} was paused and will not reply until activated again.`,
    emailKey: "botOffline",
    actionUrl: `/ai/agents/${dto.id}`,
  });
  return dto;
}

/** One reply from the agent for the in-app chat preview. Uses the saved configuration, agent knowledge, live market/web tools and linked KB collections. */
export function testAiAgent(
  ctx: AuthContext,
  id: string,
  input: z.infer<typeof testInput>,
): Promise<{ reply: string; imageBase64?: string; sources?: CitationSource[]; webMedia?: WebMediaPayload; agentic?: AgenticPayload; ms?: number }> {
  return withUsageScope({ workspaceId: ctx.workspaceId, userId: ctx.userId, origin: "agent" }, () => testAiAgentInner(ctx, id, input));
}
async function testAiAgentInner(
  ctx: AuthContext,
  id: string,
  input: z.infer<typeof testInput>,
): Promise<{ reply: string; imageBase64?: string; sources?: CitationSource[]; webMedia?: WebMediaPayload; agentic?: AgenticPayload; ms?: number }> {
  const started = Date.now();
  rateLimit(`agent-test:${ctx.userId}`, 30, 60_000);
  const [, row] = await Promise.all([assertExecutionLimit(ctx.workspaceId), loadRow(ctx, id)]);
  const config = toAgentConfig(row, ctx.workspaceId);
  if (!config.model) throw Errors.invalid("Choose a model for this agent first (step 3).");
  // Slash commands behave like they do in Telegram: market/brief/search fetch live data, image draws, describe needs a photo.
  const { cmd, input: commandInput } = parseCommandText(input.message);
  const custom = cmd ? config.commands.find((c) => c.command === cmd) : undefined;
  if (custom?.kind === "describe" || (!custom && cmd === "describe")) {
    return { reply: `Send a photo with the caption /${custom?.command ?? "describe"} in Telegram. The preview cannot attach pictures.` };
  }
  const allowsEmptyInput = custom?.kind === "brief" || custom?.command === "market" || (!custom && (cmd === "brief" || cmd === "market"));
  if (custom && !commandInput && !allowsEmptyInput) return { reply: usageText(custom) };
  if (custom?.kind === "market" || custom?.kind === "brief" || (!custom && (cmd === "stock" || cmd === "market" || cmd === "brief"))) {
    const kind = custom?.kind ?? (cmd === "brief" ? "brief" : "market");
    const cmdName = custom?.command ?? cmd ?? "market";
    if (!commandInput && !allowsEmptyInput) {
      return { reply: usageText({ command: cmdName, kind }) };
    }
    rateLimit(`agent-search:${ctx.userId}`, 15, 60_000);
    const { provider, query: parsedQuery } = commandInput ? parseSearchProviderPrefix(commandInput) : { provider: "auto" as const, query: "" };
    const effectiveQuery =
      parsedQuery ||
      (kind === "brief"
        ? custom?.instruction?.trim() || `Daily ${config.category} briefing today`
        : "NSE BSE NIFTY 50 SENSEX BANK NIFTY Indian stock market overview today");
    const agentic = await runAgenticTools({
      message: effectiveQuery,
      command: custom ?? { command: cmdName, kind, instruction: "" },
      autoSearch: true,
      marketData: kind === "market" || Boolean(config.tools.marketData),
      agentCategory: config.category,
      searchProvider: provider,
      maxResults: 6,
      maxImages: 4,
      maxVideos: 4,
    });
    const extraGuide = custom?.instruction?.trim() ? `\n\nCommand guidance: ${custom.instruction.trim()}` : "";
    const system = [buildSystemPrompt(config, [], new Date(), []), agentic.systemContext, extraGuide].filter(Boolean).join("\n\n");
    const r = await chat(
      config.model,
      [
        { role: "system", content: system },
        { role: "user", content: effectiveQuery },
      ],
      {
        temperature: Math.min(config.temperature, 0.35),
        maxTokens: Math.min(Math.max(config.maxTokens, 1536), 3072),
        thinking: false,
        timeoutMs: 22_000,
        allowFallback: true,
      },
    );
    return {
      reply: r.text.slice(0, 8000),
      ...(agentic.citations.length ? { sources: agentic.citations } : {}),
      ...(agentic.webMedia ? { webMedia: agentic.webMedia } : {}),
      ...(agentic.agenticPayload ? { agentic: agentic.agenticPayload } : {}),
      ms: Date.now() - started,
    };
  }
  if (custom?.kind === "search" || (!custom && cmd === "search")) {
    if (!commandInput) return { reply: `Usage: /${custom?.command ?? "search"} <what to search on the web>` };
    if (!custom && config.tools.webSearch === false) {
      return { reply: "Open Web Search is turned off for this agent. Enable it in Tools & Capabilities to use /search." };
    }
    rateLimit(`agent-search:${ctx.userId}`, 12, 60_000);
    const { provider, query } = parseSearchProviderPrefix(commandInput);
    if (!query) return { reply: `Usage: /${custom?.command ?? "search"} <what to search on the web>` };
    const bundle = await searchOpenWeb(query, { provider, maxResults: 6, maxImages: 4, maxVideos: 4 });
    const citations = webSearchToCitations(bundle.results);
    const extraGuide = custom?.instruction?.trim() ? `\n\nExtra search instructions: ${custom.instruction.trim()}` : "";
    const system = `${buildSystemPrompt(config, [], new Date(), [])}\n\n${buildWebSearchSystemContext(bundle)}${extraGuide}`;
    const r = await chat(
      config.model,
      [
        { role: "system", content: system },
        { role: "user", content: query },
      ],
      {
        temperature: Math.min(config.temperature, 0.45),
        maxTokens: Math.min(Math.max(config.maxTokens, 1536), 3072),
        thinking: false,
        timeoutMs: 22_000,
        allowFallback: true,
      },
    );
    return {
      reply: r.text.slice(0, 8000),
      ...(citations.length ? { sources: citations } : {}),
      webMedia: { query: bundle.query, engine: bundle.engine, providerSlug: bundle.providerSlug, images: bundle.images, videos: bundle.videos },
      ms: Date.now() - started,
    };
  }
  if (custom?.kind === "image" || (!custom && (cmd === "imagine" || isDesignCommandName(cmd)))) {
    const cmdName = custom?.command ?? cmd ?? "imagine";
    if (!commandInput) return { reply: `Usage: /${cmdName} <what to create> (on Telegram you can also send /${cmdName} alone for guided mode with a reference photo)` };
    const defaultRef = isDesignCommandName(cmdName) ? await loadAgentReferenceDataUri(config.referenceImagePath) : null;
    const refs = defaultRef ? [defaultRef] : [];
    const imageModel =
      refs.length > 0
        ? (config.imageModel?.slug === "flux-1-kontext-dev" || config.imageModel?.source === "google" || config.imageModel?.source === "openai"
            ? config.imageModel
            : await getDbDefaultImageModel(undefined, { requireReferenceImage: true, workspaceId: ctx.workspaceId }))
        : (config.imageModel ?? (await getDbDefaultImageModel()));
    if (!imageModel) throw Errors.invalid("No active image generation model is configured in the catalog.");
    rateLimit(`agent-image:${ctx.userId}`, 8, 60_000);
    const tpl = custom?.instruction?.trim() || (isDesignCommandName(cmdName) ? defaultTemplateForCommand(cmdName) : "");
    const aspectRatio = aspectForCommand(cmdName, commandInput);
    const img = await generateImage(imageModel, refs.length ? commandInput : (tpl ? imagePrompt({ instruction: tpl }, commandInput) : commandInput.slice(0, 2000)), {
      referenceImages: refs,
      aspectRatio,
      promptTemplate: tpl || undefined,
    });
    return { reply: commandInput.slice(0, 200), imageBase64: img.imageBase64, ms: Date.now() - started };
  }
  const userMessage = custom ? commandInput : input.message;
  const [knowledge, passages] = await Promise.all([
    listKnowledge(ctx, id),
    row.bot_id ? retrieveForBot(row.bot_id as string, ctx.workspaceId, userMessage, 5) : Promise.resolve([]),
  ]);
  const knowledgeItems = knowledge as KnowledgeItem[];
  const baseCitations = buildCitationSources(knowledgeItems, passages);

  const agentic =
    config.tools.autoSearch || config.tools.marketData
      ? await runAgenticTools({
          message: userMessage,
          command: custom ?? null,
          autoSearch: Boolean(config.tools.autoSearch),
          marketData: Boolean(config.tools.marketData),
          agentCategory: config.category,
          citationStartIndex: baseCitations.length + 1,
          maxResults: 6,
          maxImages: 4,
          maxVideos: 4,
        })
      : null;

  const citations = agentic ? [...baseCitations, ...agentic.citations] : baseCitations;
  const keep = config.memoryTurns * 2;
  const history = keep > 0 ? input.history.slice(-keep) : [];
  const systemParts = [
    buildSystemPrompt(config, knowledgeItems, new Date(), passages),
    custom ? commandTask(custom) : "",
    agentic?.systemContext ?? "",
  ].filter(Boolean);
  const messages: ChatMessage[] = [
    { role: "system", content: systemParts.join("\n\n") },
    ...history,
    { role: "user", content: userMessage },
  ];
  const r = await chat(config.model, messages, {
    temperature: config.temperature,
    maxTokens: Math.min(Math.max(config.maxTokens, 1536), 3072),
    thinking: false,
    timeoutMs: 22_000,
    allowFallback: true,
  });
  return {
    reply: r.text.slice(0, 8000),
    ...(citations.length ? { sources: citations } : {}),
    ...(agentic?.webMedia ? { webMedia: agentic.webMedia } : {}),
    ...(agentic?.agenticPayload ? { agentic: agentic.agenticPayload } : {}),
    ms: Date.now() - started,
  };
}

export type { AgentTools };
