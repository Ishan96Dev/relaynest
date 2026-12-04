import "server-only";
import { createAdminClient } from "@backend/lib/supabase/admin";
import { buildCitationSources, buildSystemPrompt, clampReply, type AgentCommand, type KnowledgeItem } from "@backend/server/ai/agent";
import { formatTelegramHtmlChunks, formatTelegramPlainChunks, pickFeaturedLinkPreviewUrl } from "@backend/server/ai/citations";
import { getCommandAutoFill } from "@backend/server/ai/command-autofill";
import { commandTask, parseCommandText } from "@backend/server/ai/commands";
import {
  aspectForCommand,
  defaultTemplateForCommand,
  designStyleMenu,
  detectNaturalDesignCommand,
  isDesignCommandName,
} from "@backend/server/ai/design-prompts";
import { MODEL_CATALOG, supportsImageInput } from "@backend/server/ai/model-catalog";
import { chat, type ChatMessage } from "@backend/server/ai/provider";
import { withUsageScope } from "@backend/server/ai/usage";
import { logEvent } from "@backend/server/logger";
import { notifyOwners } from "@backend/server/notifications";
import { enforceRateLimit } from "@backend/server/security/rate-limit";
import { AGENT_COLUMNS, AGENT_COLUMNS_LEGACY, toAgentConfig } from "@backend/server/services/ai-agents";
import { downloadTelegramImageAsDataUri, pickPhoto, runMediaCommand } from "@backend/server/services/ai-agent-commands";
import { runAgenticTools } from "@backend/server/services/agentic-runner";
import {
  clearDesignStep,
  deleteDesignSession,
  getDesignSession,
  upsertDesignSession,
} from "@backend/server/services/bot-design-sessions";
import { loadToken } from "@backend/server/services/bots";
import { generateAutoFillPrompt } from "@backend/server/services/command-autofill-server";
import {
  buildTelegramTriggerPayload,
  ExecutionTracer,
  finishExecutionRecord,
  safeErrorMessage,
  startExecutionRecord,
} from "@backend/server/services/execution-trace";
import { retrieveForBot } from "@backend/server/services/knowledge-retrieval";
import {
  answerCallbackQuery,
  isTelegramRateLimitError,
  sendChatAction,
  sendMessage,
  type TelegramInlineKeyboardMarkup,
  type TelegramUpdate,
} from "@backend/server/telegram/client";
import { dispatchTelegramFormattedMessages, dispatchTelegramMessage } from "@backend/server/telegram/outbound";

interface BotRef { id: string; workspace_id: string; telegram_username: string | null }

const KEEP_PER_CHAT = 60;

const DEFAULT_DESCRIBE_CMD: AgentCommand = {
  command: "describe",
  description: "Describe and analyze a photo",
  kind: "describe",
  instruction: "Analyze this image thoroughly, reading all visible text, numbers, labels, and key details.",
};

const DEFAULT_OCR_CMD: AgentCommand = {
  command: "ocr",
  description: "Extract exact text, tables & numbers (OCR)",
  kind: "describe",
  instruction: "Perform high-accuracy OCR on this image. Transcribe all printed and handwritten text verbatim, preserve tables in Markdown, and list key fields.",
};

const DEFAULT_IMAGINE_CMD: AgentCommand = {
  command: "imagine",
  description: "Generate an image from a prompt",
  kind: "image",
  instruction: "",
};

const DEFAULT_SEARCH_CMD: AgentCommand = {
  command: "search",
  description: "Search the open web with details, images & videos",
  kind: "search",
  instruction: "",
};

const DEFAULT_STOCK_CMD: AgentCommand = {
  command: "stock",
  description: "Check live NSE, BSE & MSE stock prices or detailed reports",
  kind: "market",
  instruction: "Check live NSE, BSE and MSE stock prices. Give a quick single quote or a detailed multi-exchange breakdown based on the prompt.",
};

const DEFAULT_MARKET_CMD: AgentCommand = {
  command: "market",
  description: "Today's NIFTY 50, SENSEX & Indian market overview",
  kind: "market",
  instruction: "Fetch live NIFTY 50, SENSEX, BANK NIFTY, INDIA VIX and latest Indian market headlines.",
};

const DEFAULT_BRIEF_CMD: AgentCommand = {
  command: "brief",
  description: "Run an on-demand live intelligence briefing",
  kind: "brief",
  instruction: "",
};

/**
 * Handles a Telegram update for a bot that belongs to an AI agent. Returns false when the bot has no agent,
 * so the caller falls back to the rule-based command and keyword flow.
 */
export async function handleAgentUpdate(bot: BotRef, update: TelegramUpdate): Promise<boolean> {
  const admin = createAdminClient();
  const firstRow = await admin.from("ai_agents").select(AGENT_COLUMNS).eq("bot_id", bot.id).maybeSingle();
  let row = firstRow.data;
  if (firstRow.error?.code === "42703") {
    const legacy = await admin.from("ai_agents").select(AGENT_COLUMNS_LEGACY).eq("bot_id", bot.id).maybeSingle();
    row = legacy.data as typeof row;
  }
  if (!row) return false;

  const config = toAgentConfig(row, bot.workspace_id);

  // Handle inline keyboard auto-fill button taps (callback_query: af:go:<cmd>, af:edit:<cmd>, af:q:<cmd>:<idx>).
  let callbackExtraRefFileIds: string[] = [];
  let effectiveUpdate: TelegramUpdate = update;
  if (update.callback_query?.message) {
    const cb = update.callback_query;
    const cbData = (cb.data ?? "").trim();
    const cbChat = cb.message!.chat;
    const cbChatId = String(cbChat.id);
    const cbToken = await loadToken(bot.id, bot.workspace_id);

    if (cbData.startsWith("af:edit:")) {
      const cmdName = cbData.slice("af:edit:".length).trim().toLowerCase() || "thumbnail";
      await answerCallbackQuery(cbToken, cb.id, `Ready for your /${cmdName} prompt`).catch(() => undefined);
      await sendMessage(
        cbToken,
        cbChat.id,
        `Send your custom prompt or edits for /${cmdName} (your photo is saved — send /cancel anytime).`,
      ).catch(() => undefined);
      return true;
    }

    if (cbData.startsWith("af:go:")) {
      const cmdName = cbData.slice("af:go:".length).trim().toLowerCase() || "thumbnail";
      const sess = await getDesignSession(bot.id, cbChatId);
      const savedPrompt = sess?.lastPrompt?.trim();
      if (!savedPrompt) {
        await answerCallbackQuery(cbToken, cb.id, "Session expired — send your photo again!").catch(() => undefined);
        return true;
      }
      await answerCallbackQuery(cbToken, cb.id, `Running /${cmdName}...`).catch(() => undefined);
      callbackExtraRefFileIds = sess?.refFileIds ?? [];
      await clearDesignStep(bot.id, cbChatId, bot.workspace_id);
      effectiveUpdate = {
        update_id: update.update_id,
        message: {
          message_id: cb.message!.message_id,
          chat: cbChat,
          from: cb.from,
          text: `/${cmdName} ${savedPrompt}`,
        },
      };
    } else if (cbData.startsWith("af:q:")) {
      const parts = cbData.split(":");
      const cmdName = (parts[2] ?? "").toLowerCase();
      const idx = Number(parts[3] ?? "0");
      const matched = config.commands.find((c) => c.command === cmdName);
      const resolvedKind: AgentCommand["kind"] =
        matched?.kind ??
        (isDesignCommandName(cmdName) || cmdName === "imagine"
          ? "image"
          : cmdName === "describe" || cmdName === "ocr" || cmdName === "text"
            ? "describe"
            : cmdName === "search"
              ? "search"
              : cmdName === "stock" || cmdName === "market"
                ? "market"
                : cmdName === "brief"
                  ? "brief"
                  : "chat");
      const spec = getCommandAutoFill(cmdName, resolvedKind, matched?.instruction, matched?.description);
      const chosenPrompt = spec.quickPrompts[idx]?.prompt ?? spec.defaultPrompt;
      await answerCallbackQuery(cbToken, cb.id, `Auto-filled /${cmdName}`).catch(() => undefined);
      await clearDesignStep(bot.id, cbChatId, bot.workspace_id);
      effectiveUpdate = {
        update_id: update.update_id,
        message: {
          message_id: cb.message!.message_id,
          chat: cbChat,
          from: cb.from,
          text: `/${cmdName} ${chosenPrompt}`,
        },
      };
    } else {
      await answerCallbackQuery(cbToken, cb.id).catch(() => undefined);
      return true;
    }
  }

  const msg = effectiveUpdate.message;
  const hasImageDoc = Boolean(msg?.document?.mime_type?.startsWith("image/"));
  const hasImage = Boolean(msg?.photo?.length || hasImageDoc);
  if (!msg || (!msg.text && !msg.caption && !hasImage)) return true;

  const chatId = String(msg.chat.id);
  const isPrivate = msg.chat.type === "private";
  let text = (msg.text ?? msg.caption ?? "").trim();

  // Check for an active guided design session or prior generated design (for /remix & natural photo edits).
  const designSession = await getDesignSession(bot.id, chatId);
  const replyHasImage = Boolean(msg.reply_to_message?.photo?.length || msg.reply_to_message?.document?.mime_type?.startsWith("image/"));
  const isReplyToBotPhoto = Boolean(replyHasImage && msg.reply_to_message?.from?.is_bot);
  const hasImageCommands = Boolean(config.imageModel || config.commands.some((c) => c.kind === "image"));

  // In groups, ignore unmentioned plain messages before creating an execution trace.
  const parsed = parseCommandText(text);
  const cmd = parsed.cmd;
  const custom = cmd ? config.commands.find((c) => c.command === cmd) : undefined;
  const isBuiltInDesignCmd = Boolean(!custom && cmd && (isDesignCommandName(cmd) || cmd === "remix" || cmd === "cancel"));
  const naturalDesign = !cmd
    ? detectNaturalDesignCommand(text, {
        isReplyToBotPhoto,
        hasLastResult: Boolean(designSession?.lastResultFileId),
        hasImageCommands,
      })
    : null;
  const username = bot.telegram_username?.toLowerCase();
  const mentioned = Boolean(username && text.toLowerCase().includes(`@${username}`));
  const isSpecialBranch =
    cmd === "start" ||
    cmd === "help" ||
    cmd === "reset" ||
    cmd === "cancel" ||
    Boolean(designSession?.step) ||
    Boolean(custom && custom.kind !== "chat") ||
    isBuiltInDesignCmd ||
    Boolean(naturalDesign) ||
    (!custom && (cmd === "search" || cmd === "imagine" || cmd === "describe" || cmd === "ocr" || cmd === "text" || cmd === "stock" || cmd === "market" || cmd === "brief")) ||
    Boolean(custom && !parsed.input) ||
    Boolean(hasImage && !custom);
  if (!isSpecialBranch && !isPrivate && config.tools.mentionOnly && !mentioned) {
    return true;
  }

  const started = Date.now();
  const tracer = new ExecutionTracer({ startedMs: started });
  const runState: { status: "succeeded" | "failed"; errorCode: string | null; errorMessageSafe: string | null } = {
    status: "succeeded",
    errorCode: null,
    errorMessageSafe: null,
  };
  let trigger = cmd ? `command:/${cmd}` : hasImage ? `command:/${(config.commands.find((c) => c.kind === "describe") ?? DEFAULT_DESCRIBE_CMD).command}` : "ai_message";
  const idempotencyKey = `tg:${bot.id}:${update.update_id}`;

  const triggerPayload = buildTelegramTriggerPayload(effectiveUpdate, {
    botUsername: bot.telegram_username,
    command: cmd ? `/${cmd}` : null,
    commandInput: parsed.input || null,
    kind: custom?.kind ?? (cmd ?? (hasImage ? "describe" : "chat")),
  });

  tracer.record("telegram_received", "telegram.received", {
    startedMs: started,
    finishedMs: Date.now(),
    inputSummary: {
      command: cmd ? `/${cmd}` : undefined,
      text: text || (hasImage ? "[Photo attachment]" : ""),
      chatId,
      chatType: msg.chat.type,
      fromUsername: msg.from?.username,
      fromFirstName: msg.from?.first_name,
      updateId: update.update_id,
      messageId: msg.message_id,
      hasPhoto: hasImage,
    },
    outputSummary: {
      agentName: config.name,
      botUsername: bot.telegram_username ?? undefined,
    },
  });

  const executionId = await startExecutionRecord({
    workspaceId: bot.workspace_id,
    botId: bot.id,
    triggerType: trigger,
    idempotencyKey,
    startedMs: started,
    triggerPayload,
  });

  const token = await loadToken(bot.id, bot.workspace_id);
  const send = (reply: string, nodeId = "telegram_send_reply", nodeType = "telegram.send_message") => {
    const clamped = clampReply(reply);
    return tracer.trace(
      nodeId,
      nodeType,
      { chatId, format: "text", isGroup: !isPrivate },
      () =>
        dispatchTelegramMessage({
          botId: bot.id,
          workspaceId: bot.workspace_id,
          token,
          chatId,
          kind: "text",
          text: clamped,
          isGroup: !isPrivate,
        }),
      (res) => ({
        delivered: res.delivered,
        queued: res.queued,
        messageId: res.messageId,
        chunks: 1,
        replyPreview: clamped.slice(0, 600),
      }),
    );
  };

  const sendWithButtons = (
    reply: string,
    replyMarkup?: TelegramInlineKeyboardMarkup,
    nodeId = "telegram_send_autofill",
  ) => {
    const clamped = clampReply(reply);
    if (!replyMarkup) return send(clamped, nodeId);
    return tracer.trace(
      nodeId,
      "telegram.send_message",
      { chatId, format: "text", isGroup: !isPrivate, hasButtons: true },
      () =>
        sendMessage(token, msg.chat.id, clamped, undefined, { replyMarkup }).then(
          (res) => ({ delivered: true, queued: false, messageId: res.message_id }),
          async () =>
            dispatchTelegramMessage({
              botId: bot.id,
              workspaceId: bot.workspace_id,
              token,
              chatId,
              kind: "text",
              text: clamped,
              isGroup: !isPrivate,
            }),
        ),
      (res) => ({
        delivered: res.delivered,
        queued: res.queued,
        messageId: res.messageId,
        chunks: 1,
        replyPreview: clamped.slice(0, 600),
      }),
    );
  };

  await withUsageScope(
    { workspaceId: bot.workspace_id, origin: "agent", botId: bot.id, executionId: executionId ?? undefined },
    async () => {
      try {
        let commandInput = parsed.input;
        const media = {
          config,
          input: commandInput,
          botId: bot.id,
          workspaceId: bot.workspace_id,
          token,
          chatId: msg.chat.id,
          isGroup: !isPrivate,
          photo: msg.photo,
          document: msg.document,
          replyToPhoto: msg.reply_to_message?.photo,
          replyToDocument: msg.reply_to_message?.document,
          extraFileIds: callbackExtraRefFileIds,
          tracer,
        };

        const attachedFileId =
          (msg.photo?.length ? pickPhoto(msg.photo)?.file_id : undefined) ??
          (hasImageDoc ? msg.document?.file_id : undefined);
        const attachedMime = hasImageDoc && msg.document?.mime_type ? msg.document.mime_type : "image/jpeg";

        const agentCatModel = config.model ? MODEL_CATALOG.find((m) => m.slug === config.model!.slug) : null;
        const preferredVisionModel =
          config.model && agentCatModel && supportsImageInput(agentCatModel) ? config.model : null;

        const autoFillFromAttachedImage = async (targetCmd: AgentCommand): Promise<string | null> => {
          if (!attachedFileId) return null;
          void sendChatAction(token, msg.chat.id, "typing").catch(() => undefined);
          const dataUri = await downloadTelegramImageAsDataUri(token, attachedFileId, attachedMime);
          if (!dataUri) return null;
          const auto = await generateAutoFillPrompt({
            command: targetCmd.command,
            kind: targetCmd.kind,
            description: targetCmd.description,
            instruction: targetCmd.instruction,
            image: dataUri,
            preferredModel: preferredVisionModel,
          });
          return auto.prompt;
        };

        const sendCommandAutoFillMenu = async (targetCmd: AgentCommand, extraPrefix?: string) => {
          const spec = getCommandAutoFill(targetCmd.command, targetCmd.kind, targetCmd.instruction, targetCmd.description);
          if (targetCmd.kind === "describe") {
            const body = [
              extraPrefix,
              `✨ Auto-fill for /${targetCmd.command} (${spec.label})`,
              `Attach any photo with caption /${targetCmd.command} — I will read your image and automatically generate the prompt & detailed analysis for you!`,
              `Default auto-fill prompt:\n"${spec.defaultPrompt}"`,
            ]
              .filter(Boolean)
              .join("\n\n");
            await send(body, "autofill_describe_menu");
            return;
          }
          const buttons = spec.quickPrompts.slice(0, 3).map((q, idx) => [
            { text: `✨ ${q.label.slice(0, 28)}`, callback_data: `af:q:${targetCmd.command}:${idx}` },
          ]);
          const body = [
            extraPrefix,
            `✨ Auto-fill prompts for /${targetCmd.command} (${spec.label}):`,
            `Tap a 1-click prompt below, type /${targetCmd.command} <your text>, or attach a photo with /${targetCmd.command} and I'll read it and auto-fill the prompt automatically!`,
          ]
            .filter(Boolean)
            .join("\n\n");
          await sendWithButtons(
            body,
            buttons.length ? { inline_keyboard: buttons } : undefined,
            "autofill_command_menu",
          );
        };

        const startGuidedDesign = async (cmdName: string, targetCmd?: AgentCommand) => {
          trigger = `command:/${cmdName}`;
          const label = cmdName === "thumbnail" ? "YouTube thumbnail (16:9)" : cmdName === "banner" ? "channel banner (16:9)" : cmdName === "reel" || cmdName === "story" ? "Reels / Shorts cover (9:16)" : cmdName === "poster" ? "poster (3:4)" : cmdName;
          const resolvedCmd: AgentCommand = targetCmd ?? {
            command: cmdName,
            description: `Create a ${label}`,
            kind: "image",
            instruction: defaultTemplateForCommand(cmdName),
          };
          if (attachedFileId) {
            // Photo already provided with bare /thumbnail or /imagine -> read the image via Vision LLM and auto-fill a ready prompt!
            const autoPrompt = await autoFillFromAttachedImage(resolvedCmd);
            await upsertDesignSession({
              botId: bot.id,
              chatId,
              workspaceId: bot.workspace_id,
              command: cmdName,
              step: "topic",
              topic: null,
              style: null,
              refFileIds: [attachedFileId],
              lastPrompt: autoPrompt ?? getCommandAutoFill(cmdName, "image", resolvedCmd.instruction).defaultPrompt,
            });
            if (autoPrompt) {
              await sendWithButtons(
                `✨ I read your photo and auto-filled a /${cmdName} prompt:\n\n"${autoPrompt}"\n\nTap ✨ Generate Now to create it immediately, or reply with your own game, video title, or topic! (Send /cancel anytime.)`,
                {
                  inline_keyboard: [
                    [
                      { text: "✨ Generate Now", callback_data: `af:go:${cmdName}` },
                      { text: "✏️ Customize Topic", callback_data: `af:edit:${cmdName}` },
                    ],
                  ],
                },
                "autofill_image_design",
              );
            } else {
              await send(`Got your reference photo! What game, video title, or topic should go on this ${label}?\n\nExample: Assassin's Creed Shadows LIVE STREAM\n(Send /cancel anytime to stop.)`);
            }
            return;
          }
          await upsertDesignSession({
            botId: bot.id,
            chatId,
            workspaceId: bot.workspace_id,
            command: cmdName,
            step: "photo",
            topic: null,
            style: null,
            refFileIds: [],
          });
          const defaultNote = config.referenceImagePath
            ? ' (or reply "skip" to use this bot\'s default photo)'
            : ' (or reply "skip" for text-only)';
          const spec = getCommandAutoFill(cmdName, "image", resolvedCmd.instruction, resolvedCmd.description);
          const quickButtons = spec.quickPrompts.slice(0, 3).map((q, idx) => [
            { text: `✨ ${q.label.slice(0, 28)}`, callback_data: `af:q:${cmdName}:${idx}` },
          ]);
          await sendWithButtons(
            `Let's create your ${label}!\n\nStep 1/3 — Send your face/reference photo${defaultNote}, or tap a 1-click auto-filled prompt below.\n(Tip: attach a photo with /${cmdName} and I'll auto-generate a tailored prompt from it! Send /cancel to exit.)`,
            quickButtons.length ? { inline_keyboard: quickButtons } : undefined,
            "guided_design_step1",
          );
        };

        const { data: staticCmdRow } = cmd
          ? await admin
              .from("bot_commands")
              .select("response_type, response_config, enabled")
              .eq("bot_id", bot.id)
              .eq("command", cmd)
              .eq("enabled", true)
              .maybeSingle()
          : { data: null };
        const staticTextReply =
          staticCmdRow?.response_type === "text"
            ? (((staticCmdRow.response_config as { text?: string } | null)?.text) ?? "").trim()
            : "";

        if (cmd === "start") {
          trigger = "command:/start";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/start" },
            outputSummary: { command: "/start", kind: staticTextReply ? "custom-text" : "built-in" },
          });
          await send(staticTextReply || (config.welcomeMessage ?? `Hi! I'm ${config.name}. ${config.description}`));
        } else if (cmd === "help") {
          trigger = "command:/help";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/help" },
            outputSummary: { command: "/help", kind: staticTextReply ? "custom-text" : "built-in" },
          });
          const customLines = config.commands.map((c) => `• /${c.command} — ${c.description}`);
          const defaultLines = [
            ...(config.tools.marketData && !config.commands.some((c) => c.command === "stock")
              ? ["• /stock <symbol> — live NSE, BSE & MSE stock quote or detailed analysis"]
              : []),
            ...(config.tools.marketData && !config.commands.some((c) => c.command === "market")
              ? ["• /market — live NIFTY 50, SENSEX & Indian market overview"]
              : []),
            ...((config.tools.autoSearch || config.tools.webSearch !== false) && !config.commands.some((c) => c.command === "brief")
              ? ["• /brief [topic] — live intelligence briefing"]
              : []),
            ...(config.tools.webSearch !== false && !config.commands.some((c) => c.command === "search")
              ? ["• /search <topic> — search the open web with summaries, tables, links, images & videos"]
              : []),
            ...(!config.commands.some((c) => c.command === "thumbnail")
              ? ["• /thumbnail [topic] — create a 16:9 YouTube thumbnail (send with a photo, or alone for guided mode)"]
              : []),
            ...(!config.commands.some((c) => c.command === "remix")
              ? ["• /remix <changes> — edit your last design or swap your photo (e.g. send a photo with /remix use my this image)"]
              : []),
            "• /imagine <prompt> — generate a high-detail image",
            "• /describe (with a photo) — analyze images, text, charts & auto-generate a reusable prompt",
            ...(!config.commands.some((c) => c.command === "ocr")
              ? ["• /ocr (with a photo) — extract exact printed/handwritten text, tables & numbers"]
              : []),
            "• /reset — clear our conversation",
          ];
          await send(
            staticTextReply ||
              `I'm ${config.name}. Send me a message or photo and I'll answer in detail.${config.tools.autoSearch || config.tools.marketData ? " I automatically search live data when needed." : ""}\n\nCommands (tap any command alone for 1-click auto-fill prompts, or attach an image + command to auto-generate the prompt from your photo!):\n${[...customLines, ...defaultLines].join("\n")}`,
          );
        } else if (cmd === "cancel") {
          trigger = "command:/cancel";
          await clearDesignStep(bot.id, chatId, bot.workspace_id);
          await send("Cancelled the current design step. Send /thumbnail or any message whenever you're ready.");
        } else if (cmd === "reset") {
          trigger = "command:/reset";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/reset" },
            outputSummary: { command: "/reset", kind: "built-in" },
          });
          await tracer.trace(
            "clear_memory",
            "memory.clear",
            { agentId: config.id, chatId },
            async () => {
              await Promise.all([
                admin.from("ai_agent_messages").delete().eq("agent_id", config.id).eq("chat_id", chatId),
                deleteDesignSession(bot.id, chatId),
              ]);
            },
            () => ({ cleared: true }),
          );
          await send("Conversation cleared.");
        } else if (!cmd && designSession?.step) {
          // Guided multi-step design wizard (/thumbnail -> photo -> topic -> style -> generate).
          const activeCmdName = designSession.command || "thumbnail";
          const activeCustom = config.commands.find((c) => c.command === activeCmdName);
          const designCmd: AgentCommand = activeCustom ?? {
            command: activeCmdName,
            description: `Create a ${activeCmdName}`,
            kind: "image",
            instruction: defaultTemplateForCommand(activeCmdName),
          };
          trigger = `command:/${activeCmdName}`;

          if (designSession.step === "photo") {
            const isSkip = /^(skip|none|no|default)$/i.test(text);
            if (!attachedFileId && !isSkip) {
              // If the user typed a full topic right away instead of sending a photo, advance cleanly using default/no photo!
              await upsertDesignSession({
                botId: bot.id,
                chatId,
                workspaceId: bot.workspace_id,
                step: "style",
                topic: text.slice(0, 800),
                refFileIds: [],
              });
              await send(`Got your topic: "${text.slice(0, 120)}"!\n\nStep 3/3 — Pick a style (reply 1-4, type your own, or reply "go" for auto):\n${designStyleMenu()}`);
            } else {
              await upsertDesignSession({
                botId: bot.id,
                chatId,
                workspaceId: bot.workspace_id,
                step: "topic",
                refFileIds: attachedFileId ? [attachedFileId] : [],
              });
              await send(
                attachedFileId
                  ? `Photo received!\n\nStep 2/3 — What game, video title, or topic should go on this ${activeCmdName}?\nExample: Assassin's Creed Shadows LIVE STREAM`
                  : `Okay, continuing without a new photo.\n\nStep 2/3 — What game, video title, or topic should go on this ${activeCmdName}?\nExample: Assassin's Creed Shadows LIVE STREAM`,
              );
            }
          } else if (designSession.step === "topic") {
            if (attachedFileId && !text) {
              // User sent a second reference photo (e.g. game art + face!) — keep collecting up to 4!
              const nextRefs = [...designSession.refFileIds, attachedFileId].slice(0, 4);
              await upsertDesignSession({ botId: bot.id, chatId, workspaceId: bot.workspace_id, refFileIds: nextRefs });
              await send(`Added reference photo #${nextRefs.length}! Now tell me the game, title, or topic to put on the ${activeCmdName}.`);
            } else if (!text) {
              await send(`Please type the game, title, or topic for your ${activeCmdName}.`);
            } else {
              const nextRefs = attachedFileId ? [...designSession.refFileIds, attachedFileId].slice(0, 4) : designSession.refFileIds;
              await upsertDesignSession({
                botId: bot.id,
                chatId,
                workspaceId: bot.workspace_id,
                step: "style",
                topic: text.slice(0, 800),
                refFileIds: nextRefs,
              });
              await send(`Awesome!\n\nStep 3/3 — Pick a style (reply 1-4, describe your own, or reply "go" to generate now):\n${designStyleMenu()}`);
            }
          } else if (designSession.step === "style") {
            const chosenStyle = /^(go|auto|default|skip|ok|generate)$/i.test(text) ? "" : text;
            const finalRefs = attachedFileId ? [...designSession.refFileIds, attachedFileId].slice(0, 4) : designSession.refFileIds;
            const finalTopic = designSession.topic || text || `Creative ${activeCmdName}`;
            await clearDesignStep(bot.id, chatId, bot.workspace_id);
            await runMediaCommand({
              ...media,
              photo: undefined,
              document: undefined,
              command: designCmd,
              input: finalTopic,
              extraFileIds: finalRefs,
              aspectRatio: aspectForCommand(activeCmdName, finalTopic),
              style: chosenStyle || undefined,
              skipDefaultRef: finalRefs.length === 0 && !config.referenceImagePath,
            });
          }
        } else if (cmd === "remix" || (naturalDesign?.kind === "remix")) {
          trigger = "command:/remix";
          const changeText = (cmd === "remix" ? parsed.input : text).trim();
          const prevFileId = designSession?.lastResultFileId ?? undefined;
          const hasTargetImage = Boolean(prevFileId || replyHasImage || hasImage);
          if (!changeText) {
            await send(
              hasTargetImage
                ? 'Tell me what to change! Example: /remix make the title bigger and add a red LIVE badge — or send a new photo with caption /remix use my this image.'
                : 'No recent image to remix yet. Create one first with /thumbnail <topic> (or reply to any photo with /remix <changes>).',
            );
          } else if (!hasTargetImage) {
            await send('No recent design found to remix. Start one with /thumbnail <topic> or reply directly to a photo with /remix <changes>.');
          } else {
            const baseCmdName = designSession?.command || "thumbnail";
            const remixCmd: AgentCommand = {
              command: "remix",
              description: "Edit or remix the previous generated image",
              kind: "image",
              instruction: "",
            };
            tracer.record("route_command", "command.parsed", {
              inputSummary: { command: "/remix", input: changeText, hasNewPhoto: hasImage, hasPrevResult: Boolean(prevFileId) },
              outputSummary: { command: "/remix", kind: "image", remix: true },
            });
            await runMediaCommand({
              ...media,
              command: remixCmd,
              input: changeText,
              extraFileIds: prevFileId ? [prevFileId] : [],
              aspectRatio: aspectForCommand(baseCmdName, designSession?.lastPrompt ?? changeText),
              remix: true,
            });
          }
        } else if (!custom && staticTextReply) {
          trigger = `command:/${cmd}`;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${cmd}` },
            outputSummary: { command: `/${cmd}`, kind: "text", source: "bot_commands" },
          });
          await send(staticTextReply);
        } else if (custom && custom.kind === "image" && !commandInput) {
          await startGuidedDesign(custom.command, custom);
        } else if (custom && custom.kind !== "chat") {
          trigger = `command:/${custom.command}`;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${custom.command}`, input: commandInput, hasPhoto: hasImage },
            outputSummary: { command: `/${custom.command}`, kind: custom.kind, custom: true },
          });
          if (custom.kind === "describe" && !hasImage) {
            await sendCommandAutoFillMenu(custom);
          } else if (!commandInput && custom.kind !== "describe" && custom.kind !== "brief" && custom.command !== "market") {
            const autoPrompt = await autoFillFromAttachedImage(custom);
            if (autoPrompt) {
              await send(`✨ Auto-filled /${custom.command} from your image:\n"${autoPrompt}"`, "autofill_image_notice");
              await runMediaCommand({ ...media, input: autoPrompt, command: custom });
            } else {
              await sendCommandAutoFillMenu(custom);
            }
          } else {
            await runMediaCommand({ ...media, input: commandInput, command: custom });
          }
        } else if (!custom && cmd && isDesignCommandName(cmd)) {
          if (!commandInput) {
            await startGuidedDesign(cmd);
          } else {
            trigger = `command:/${cmd}`;
            const builtInDesign: AgentCommand = {
              command: cmd,
              description: `Create a ${cmd}`,
              kind: "image",
              instruction: defaultTemplateForCommand(cmd),
            };
            tracer.record("route_command", "command.parsed", {
              inputSummary: { command: `/${cmd}`, input: commandInput, hasPhoto: hasImage },
              outputSummary: { command: `/${cmd}`, kind: "image", design: true },
            });
            await runMediaCommand({
              ...media,
              input: commandInput,
              command: builtInDesign,
              aspectRatio: aspectForCommand(cmd, commandInput),
            });
          }
        } else if (naturalDesign?.kind === "design" && (hasImage || hasImageCommands)) {
          const cmdName = naturalDesign.command;
          trigger = `command:/${cmdName}`;
          const matchedCmd = config.commands.find((c) => c.command === cmdName && c.kind === "image") ?? {
            command: cmdName,
            description: `Create a ${cmdName}`,
            kind: "image",
            instruction: defaultTemplateForCommand(cmdName),
          };
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${cmdName}`, input: text, hasPhoto: hasImage, naturalDesign: true },
            outputSummary: { command: `/${cmdName}`, kind: "image", design: true },
          });
          await runMediaCommand({
            ...media,
            command: matchedCmd,
            input: text,
            aspectRatio: aspectForCommand(cmdName, text),
          });
        } else if (!custom && cmd === "search") {
          trigger = "command:/search";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/search", input: commandInput, hasPhoto: hasImage },
            outputSummary: { command: "/search", kind: "search", webSearchEnabled: config.tools.webSearch !== false },
          });
          if (config.tools.webSearch === false) {
            await send("Web search is currently disabled for this bot. Enable Open Web Search in Agent Tools to use /search.");
          } else if (!commandInput) {
            const autoPrompt = await autoFillFromAttachedImage(DEFAULT_SEARCH_CMD);
            if (autoPrompt) {
              await send(`✨ Auto-filled /search from your image:\n"${autoPrompt}"`, "autofill_image_notice");
              await runMediaCommand({ ...media, input: autoPrompt, command: DEFAULT_SEARCH_CMD });
            } else {
              await sendCommandAutoFillMenu(DEFAULT_SEARCH_CMD);
            }
          } else {
            await runMediaCommand({ ...media, input: commandInput, command: DEFAULT_SEARCH_CMD });
          }
        } else if (!custom && (cmd === "stock" || cmd === "market")) {
          trigger = `command:/${cmd}`;
          const builtInCmd = cmd === "stock" ? DEFAULT_STOCK_CMD : DEFAULT_MARKET_CMD;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${cmd}`, input: commandInput, hasPhoto: hasImage },
            outputSummary: { command: `/${cmd}`, kind: "market", marketDataEnabled: Boolean(config.tools.marketData || config.tools.webSearch !== false) },
          });
          if (cmd === "stock" && !commandInput) {
            const autoPrompt = await autoFillFromAttachedImage(DEFAULT_STOCK_CMD);
            if (autoPrompt) {
              await send(`✨ Auto-filled /stock from your image:\n"${autoPrompt}"`, "autofill_image_notice");
              await runMediaCommand({ ...media, input: autoPrompt, command: DEFAULT_STOCK_CMD });
            } else {
              await sendCommandAutoFillMenu(DEFAULT_STOCK_CMD);
            }
          } else {
            await runMediaCommand({ ...media, input: commandInput, command: builtInCmd });
          }
        } else if (!custom && cmd === "brief") {
          trigger = "command:/brief";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/brief", input: commandInput },
            outputSummary: { command: "/brief", kind: "brief" },
          });
          await runMediaCommand({ ...media, input: commandInput, command: DEFAULT_BRIEF_CMD });
        } else if (!custom && cmd === "imagine") {
          trigger = "command:/imagine";
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: "/imagine", input: commandInput, hasPhoto: hasImage },
            outputSummary: { command: "/imagine", kind: "image", model: config.imageModel?.slug ?? "catalog-default" },
          });
          if (!commandInput) {
            await startGuidedDesign("imagine", DEFAULT_IMAGINE_CMD);
          } else {
            await runMediaCommand({ ...media, input: commandInput, command: DEFAULT_IMAGINE_CMD });
          }
        } else if (!custom && (cmd === "describe" || cmd === "ocr" || cmd === "text")) {
          const visionCmd = cmd === "ocr" || cmd === "text" ? { ...DEFAULT_OCR_CMD, command: cmd } : DEFAULT_DESCRIBE_CMD;
          trigger = `command:/${cmd}`;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${cmd}`, input: commandInput, hasPhoto: hasImage },
            outputSummary: { command: `/${cmd}`, kind: "describe" },
          });
          if (!hasImage) {
            await sendCommandAutoFillMenu(visionCmd);
          } else {
            await runMediaCommand({ ...media, input: commandInput, command: visionCmd });
          }
        } else if (custom && !commandInput && !attachedFileId) {
          trigger = `command:/${custom.command}`;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${custom.command}` },
            outputSummary: { command: `/${custom.command}`, kind: custom.kind, missingInput: true },
          });
          await sendCommandAutoFillMenu(custom);
        } else if (hasImage && !custom) {
          const describe = config.commands.find((c) => c.kind === "describe") ?? DEFAULT_DESCRIBE_CMD;
          trigger = `command:/${describe.command}`;
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: `/${describe.command}`, caption: text, hasPhoto: true },
            outputSummary: { command: `/${describe.command}`, kind: "describe", autoMatchedPhoto: true },
          });
          await runMediaCommand({ ...media, input: text, command: describe });
        } else if (!config.model) {
          runState.status = "failed";
          runState.errorCode = "NO_MODEL";
          runState.errorMessageSafe = "No AI model is configured for this agent yet.";
          tracer.record("model_check", "ai.chat", {
            status: "failed",
            errorCode: runState.errorCode,
            errorMessageSafe: runState.errorMessageSafe,
          });
          await send(config.fallbackMessage ?? "This bot does not have an AI model configured yet.", "fallback_reply", "telegram.fallback_sent");
        } else {
          if (custom && !commandInput && attachedFileId) {
            const autoPrompt = await autoFillFromAttachedImage(custom);
            if (autoPrompt) {
              commandInput = autoPrompt;
              await send(`✨ Auto-filled /${custom.command} from your image:\n"${autoPrompt}"`, "autofill_image_notice");
            } else {
              await sendCommandAutoFillMenu(custom);
              return;
            }
          }
          if (username) text = text.replace(new RegExp(`@${username}`, "ig"), "").trim() || text;
          // Respect explicit enabled keyword auto-reply rules stored in `public.bot_responses`.
          if (!custom && text) {
            const { data: kwRules } = await admin
              .from("bot_responses")
              .select("match_value, response_text")
              .eq("bot_id", bot.id)
              .eq("match_type", "keyword")
              .eq("enabled", true)
              .order("priority", { ascending: true });
            const kwHit = (kwRules ?? []).find(
              (r) => r.match_value && text.toLowerCase().includes(String(r.match_value).toLowerCase()),
            );
            if (kwHit?.response_text) {
              trigger = "keyword";
              tracer.record("match_keyword", "rule.matched", {
                inputSummary: { ruleType: "keyword", text: text.slice(0, 200) },
                outputSummary: { ruleType: "keyword", matchedValue: String(kwHit.match_value) },
              });
              await send(String(kwHit.response_text));
              return;
            }
          }
          if (custom) {
            trigger = `command:/${custom.command}`;
            text = commandInput;
          }
          tracer.record("route_command", "command.parsed", {
            inputSummary: { command: custom ? `/${custom.command}` : undefined, textPreview: text.slice(0, 300) },
            outputSummary: { command: custom ? `/${custom.command}` : undefined, kind: "chat", model: config.model.slug },
          });

          await enforceRateLimit(`chat:${bot.id}:${chatId}`, 25, 60_000);
          if (config.tools.typing) void sendChatAction(token, msg.chat.id, "typing").catch(() => undefined);

          const [{ data: knowledge }, { data: past }, passages] = await tracer.trace(
            "load_context",
            "context.load",
            { agentId: config.id, memoryTurns: config.memoryTurns, queryPreview: text.slice(0, 200) },
            () =>
              Promise.all([
                admin.from("ai_agent_knowledge").select("title, content").eq("agent_id", config.id).order("created_at"),
                config.memoryTurns > 0
                  ? admin.from("ai_agent_messages").select("role, content").eq("agent_id", config.id).eq("chat_id", chatId).order("id", { ascending: false }).limit(config.memoryTurns * 2)
                  : Promise.resolve({ data: [] as { role: string; content: string }[] }),
                retrieveForBot(bot.id, bot.workspace_id, text, 5),
              ]),
            ([kRes, pRes, kbPassages]) => ({
              agentKnowledge: kRes.data?.length ?? 0,
              memoryMessages: pRes.data?.length ?? 0,
              kbPassages: kbPassages.length,
            }),
          );
          const knowledgeItems = (knowledge ?? []) as KnowledgeItem[];
          const history = ((past ?? []) as { role: "user" | "assistant"; content: string }[]).reverse();
          const baseCitations = buildCitationSources(knowledgeItems, passages);

          // Autonomous Agentic Research: automatically fetch live NSE/BSE/MSE market quotes & web sources when enabled.
          const agentic =
            config.tools.autoSearch || config.tools.marketData
              ? await runAgenticTools({
                  message: text,
                  command: custom ?? null,
                  autoSearch: Boolean(config.tools.autoSearch),
                  marketData: Boolean(config.tools.marketData),
                  agentCategory: config.category,
                  citationStartIndex: baseCitations.length + 1,
                  maxResults: 6,
                  maxImages: 3,
                  maxVideos: 3,
                  tracer,
                })
              : null;

          const citations = agentic ? [...baseCitations, ...agentic.citations] : baseCitations;
          const systemParts = [
            buildSystemPrompt(config, knowledgeItems, new Date(), passages),
            custom ? commandTask(custom) : "",
            agentic?.systemContext ?? "",
          ].filter(Boolean);
          const messages: ChatMessage[] = [
            { role: "system", content: systemParts.join("\n\n") },
            ...history,
            { role: "user", content: text.slice(0, 4000) },
          ];

          // Run in fast non-thinking mode with generous token budget + resilient NVIDIA fallback so Telegram answers are rich & fast.
          const r = await tracer.trace(
            "ai_chat",
            "ai.chat",
            {
              model: config.model.apiModelId,
              modelSlug: config.model.slug,
              source: config.model.source,
              temperature: config.temperature,
              maxTokens: Math.min(Math.max(config.maxTokens, 1536), 3072),
              promptPreview: text.slice(0, 400),
              citations: citations.length,
              agenticPlan: agentic?.plan.reason ?? "none",
            },
            () =>
              chat(config.model!, messages, {
                temperature: config.temperature,
                maxTokens: Math.min(Math.max(config.maxTokens, 1536), 3072),
                thinking: false,
                timeoutMs: 20_000,
                allowFallback: true,
              }),
            (res) => ({
              modelUsed: res.modelUsed ?? config.model!.apiModelId,
              modelSlug: res.modelSlug ?? config.model!.slug,
              source: res.source ?? config.model!.source,
              usedFallback: Boolean(res.usedFallback),
              promptTokens: res.usage.promptTokens,
              completionTokens: res.usage.completionTokens,
              totalTokens: res.usage.totalTokens,
              costUsd: res.usage.costUsd ?? 0,
              outputPreview: res.text.slice(0, 800),
            }),
          );

          const mediaLinks = agentic?.webMedia?.videos.length ? { videos: agentic.webMedia.videos } : undefined;
          const htmlChunks = formatTelegramHtmlChunks(r.text, citations, mediaLinks);
          const plainChunks = formatTelegramPlainChunks(r.text, citations, mediaLinks);
          const previewUrl = pickFeaturedLinkPreviewUrl(r.text, citations, mediaLinks);
          await tracer.trace(
            "telegram_send_reply",
            "telegram.send_message",
            { chatId, chunks: htmlChunks.length, format: "html", linkPreviewUrl: previewUrl ?? undefined },
            () =>
              dispatchTelegramFormattedMessages({
                botId: bot.id,
                workspaceId: bot.workspace_id,
                token,
                chatId: msg.chat.id,
                htmlChunks,
                plainChunks,
                linkPreviewUrl: previewUrl,
                preferLargeMedia: Boolean(mediaLinks?.videos.length),
                isGroup: !isPrivate,
              }),
            (res) => ({
              deliveredCount: res.deliveredCount,
              queuedCount: res.queuedCount,
              messageIds: res.messageIds,
              chunks: htmlChunks.length,
              replyPreview: r.text.slice(0, 600),
            }),
          );

          if (config.memoryTurns > 0) {
            await tracer.trace(
              "save_memory",
              "memory.save",
              { chatId, memoryTurns: config.memoryTurns },
              async () => {
                await admin.from("ai_agent_messages").insert([
                  { workspace_id: bot.workspace_id, agent_id: config.id, chat_id: chatId, role: "user", content: text.slice(0, 4000) },
                  { workspace_id: bot.workspace_id, agent_id: config.id, chat_id: chatId, role: "assistant", content: r.text.slice(0, 7900) },
                ]);
                await prune(config.id, chatId);
              },
              () => ({ savedTurns: 1 }),
            );
          }
        }
      } catch (e) {
        runState.status = "failed";
        const code = (e as { code?: string }).code;
        const tgLimited = isTelegramRateLimitError(e);
        const isImageTrigger =
          custom?.kind === "image" ||
          (!custom && (cmd === "imagine" || cmd === "remix" || isDesignCommandName(cmd))) ||
          Boolean(naturalDesign);
        runState.errorCode = tgLimited ? "TELEGRAM_RATE_LIMITED" : code === "RATE_LIMITED" ? "RATE_LIMITED" : code || "AI_FAILED";
        runState.errorMessageSafe = safeErrorMessage(e, "An upstream error prevented a reply on Telegram.");
        logEvent("backend", "error", `Telegram agent failed (${runState.errorCode}): ${runState.errorMessageSafe}`, { botId: bot.id, trigger });
        // Never fire an extra fallback message into a chat that Telegram just rate-limited.
        if (!tgLimited) {
          if (runState.errorCode === "PAID_SPEND_LIMIT_REACHED") {
            await send(
              `⚠️ ${runState.errorMessageSafe}\n\nThis bot will not use this paid model until the workspace owner raises the credit spend limit or switches models in RelayNest Analytics.`,
              "paid_limit_reply",
              "telegram.fallback_sent",
            ).catch(() => undefined);
          } else if (runState.errorCode === "RATE_LIMITED") {
            await send("You're sending messages very quickly — please wait a few seconds and try again.", "fallback_reply", "telegram.fallback_sent").catch(() => undefined);
          } else if (runState.errorCode === "IMAGE_CONTENT_FILTERED") {
            await send(
              "The image safety filter blocked that prompt (brand names or copyrighted character names can trigger it). Try describing the look, colors, and scene visually instead.",
              "fallback_reply",
              "telegram.fallback_sent",
            ).catch(() => undefined);
          } else if (isImageTrigger && runState.errorCode === "PROVIDER_TIMEOUT") {
            await send(
              "Image generation took too long at the provider — please try again in a moment.",
              "fallback_reply",
              "telegram.fallback_sent",
            ).catch(() => undefined);
          } else if (isImageTrigger) {
            await send(
              "Image generation is temporarily unavailable right now — please try your /imagine prompt again in a moment.",
              "fallback_reply",
              "telegram.fallback_sent",
            ).catch(() => undefined);
          } else {
            await send(config.fallbackMessage ?? "Sorry, I couldn't answer that right now. Please try again in a moment.", "fallback_reply", "telegram.fallback_sent").catch(() => undefined);
          }
        }
      }
    },
  );

  await finishExecutionRecord({
    executionId,
    workspaceId: bot.workspace_id,
    botId: bot.id,
    triggerType: trigger,
    status: runState.status,
    startedMs: started,
    errorCode: runState.errorCode,
    errorMessageSafe: runState.errorMessageSafe,
    idempotencyKey,
    triggerPayload,
    tracer,
    incrementMessages: true,
  });

  if (
    runState.status === "failed" &&
    runState.errorCode !== "IMAGE_CONTENT_FILTERED" &&
    runState.errorCode !== "PAID_SPEND_LIMIT_REACHED"
  ) {
    void notifyOwners(bot.workspace_id, {
      kind: "agent_execution_failed",
      title: `AI Agent reply failed: ${config.name}`,
      body:
        runState.errorCode === "NO_MODEL"
          ? "No AI model is assigned to this agent. Select a model in AI Agents."
          : runState.errorCode === "RATE_LIMITED"
            ? "The agent hit its chat rate limit while replying to Telegram."
            : runState.errorCode === "PROVIDER_TIMEOUT"
              ? "The upstream AI provider timed out before replying to Telegram."
              : "An upstream AI provider error prevented a reply on Telegram.",
      actionUrl: `/ai/agents/${config.id}`,
      dedupeHours: 1,
      dedupeByTitle: true,
    });
  }
  return true;
}

/** Keeps only the newest messages of a chat so memory stays small. */
async function prune(agentId: string, chatId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("ai_agent_messages").select("id").eq("agent_id", agentId).eq("chat_id", chatId).order("id", { ascending: false }).range(KEEP_PER_CHAT, KEEP_PER_CHAT);
  const cutoff = data?.[0]?.id as number | undefined;
  if (cutoff) await admin.from("ai_agent_messages").delete().eq("agent_id", agentId).eq("chat_id", chatId).lte("id", cutoff);
}
