import "server-only";
import { createAdminClient } from "@backend/lib/supabase/admin";

export type DesignStep = "photo" | "topic" | "style";

export interface BotDesignSession {
  botId: string;
  chatId: string;
  workspaceId: string;
  command: string | null;
  step: DesignStep | null;
  topic: string | null;
  style: string | null;
  refFileIds: string[];
  lastResultFileId: string | null;
  lastPrompt: string | null;
  updatedAt: string;
}

const STEP_TTL_MS = 20 * 60_000;
const REMIX_TTL_MS = 24 * 60 * 60_000;

function toSession(r: Record<string, unknown>): BotDesignSession {
  const updatedAt = String(r.updated_at ?? new Date().toISOString());
  const ageMs = Date.now() - Date.parse(updatedAt);
  const rawStep = (r.step as DesignStep | null) ?? null;
  const step = rawStep && ageMs <= STEP_TTL_MS ? rawStep : null;
  const lastResultFileId = ageMs <= REMIX_TTL_MS ? ((r.last_result_file_id as string | null) ?? null) : null;
  const refFileIds = Array.isArray(r.ref_file_ids) ? (r.ref_file_ids as unknown[]).map(String).filter(Boolean).slice(0, 4) : [];
  return {
    botId: r.bot_id as string,
    chatId: r.chat_id as string,
    workspaceId: r.workspace_id as string,
    command: (r.command as string | null) ?? null,
    step,
    topic: (r.topic as string | null) ?? null,
    style: (r.style as string | null) ?? null,
    refFileIds,
    lastResultFileId,
    lastPrompt: (r.last_prompt as string | null) ?? null,
    updatedAt,
  };
}

/** Loads the per-chat Telegram design session (active guided wizard step + last generated image for /remix). */
export async function getDesignSession(botId: string, chatId: string): Promise<BotDesignSession | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("bot_design_sessions")
      .select("bot_id, chat_id, workspace_id, command, step, topic, style, ref_file_ids, last_result_file_id, last_prompt, updated_at")
      .eq("bot_id", botId)
      .eq("chat_id", chatId)
      .maybeSingle();
    if (error || !data) return null;
    return toSession(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

export interface UpsertDesignSessionInput {
  botId: string;
  chatId: string;
  workspaceId: string;
  command?: string | null;
  step?: DesignStep | null;
  topic?: string | null;
  style?: string | null;
  refFileIds?: string[];
  lastResultFileId?: string | null;
  lastPrompt?: string | null;
}

/** Upserts the chat's design session in Supabase. Never throws so Telegram replies stay resilient before migration push. */
export async function upsertDesignSession(input: UpsertDesignSessionInput): Promise<void> {
  try {
    const existing = await getDesignSession(input.botId, input.chatId);
    const payload = {
      bot_id: input.botId,
      chat_id: input.chatId,
      workspace_id: input.workspaceId,
      command: input.command !== undefined ? input.command : (existing?.command ?? null),
      step: input.step !== undefined ? input.step : (existing?.step ?? null),
      topic: input.topic !== undefined ? input.topic : (existing?.topic ?? null),
      style: input.style !== undefined ? input.style : (existing?.style ?? null),
      ref_file_ids: input.refFileIds !== undefined ? input.refFileIds.slice(0, 4) : (existing?.refFileIds ?? []),
      last_result_file_id: input.lastResultFileId !== undefined ? input.lastResultFileId : (existing?.lastResultFileId ?? null),
      last_prompt: input.lastPrompt !== undefined ? input.lastPrompt : (existing?.lastPrompt ?? null),
      updated_at: new Date().toISOString(),
    };
    await createAdminClient()
      .from("bot_design_sessions")
      .upsert(payload, { onConflict: "bot_id,chat_id" });
  } catch {
    // Non-fatal if migration 20260101002700 is pending.
  }
}

/** Clears the active guided step while preserving `lastResultFileId` so /remix still works. */
export async function clearDesignStep(botId: string, chatId: string, workspaceId: string): Promise<void> {
  await upsertDesignSession({ botId, chatId, workspaceId, step: null, topic: null, style: null, refFileIds: [] });
}

/** Deletes the chat's entire design session (used on /reset). */
export async function deleteDesignSession(botId: string, chatId: string): Promise<void> {
  try {
    await createAdminClient().from("bot_design_sessions").delete().eq("bot_id", botId).eq("chat_id", chatId);
  } catch {
    // Ignore if table not migrated yet.
  }
}
