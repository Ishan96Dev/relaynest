"use client";
/* The avatar can be a local blob URL, which next/image cannot optimise. */
/* eslint-disable @next/next/no-img-element */
import { ArrowLeft, Bot, Loader2, MoreVertical, Paperclip, Send, Slash, Sparkles, X } from "lucide-react";
import * as React from "react";
import type { AgentCommand } from "@backend/lib/validation/schemas";
import type { CitationSource } from "@backend/server/ai/citations";
import { getCommandAutoFill } from "@backend/server/ai/command-autofill";
import type { AgenticPayload } from "@backend/server/ai/market-data-types";
import type { WebMediaPayload } from "@backend/server/ai/web-search-types";
import { AgenticActivityPanel } from "@/components/ai/agentic-activity-panel";
import { CitedText, MessageLinkPreviews, SourcesPanel } from "@/components/ai/citations-panel";
import { CopyBubbleButton } from "@/components/ai/copy-bubble-button";
import { WebMediaPanel } from "@/components/ai/web-media-panel";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { IconTile } from "@/components/ui/icon-tile";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface Msg {
  id: number;
  from: "user" | "bot";
  text: string;
  time: string;
  error?: boolean;
  image?: string;
  sources?: CitationSource[];
  webMedia?: WebMediaPayload;
  agentic?: AgenticPayload;
  ms?: number;
}

const nowTime = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const GREETING = (name: string): Msg => ({ id: 1, from: "bot", text: `Hi! I'm ${name}. How can I help?`, time: nowTime() });
const sniffMime = (b64: string) => (b64.startsWith("iVBOR") ? "image/png" : b64.startsWith("UklGR") ? "image/webp" : "image/jpeg");

const DEFAULT_PREVIEW_COMMANDS: AgentCommand[] = [
  { command: "describe", description: "Describe & analyze a photo", kind: "describe", instruction: "" },
  { command: "ocr", description: "Extract text & tables (OCR)", kind: "describe", instruction: "" },
  { command: "thumbnail", description: "Create a 16:9 YouTube thumbnail", kind: "image", instruction: "" },
  { command: "stock", description: "Live NSE/BSE/MSE stock quote", kind: "market", instruction: "" },
  { command: "search", description: "Live web search", kind: "search", instruction: "" },
];

/**
 * Telegram-style chat with `/` slash-command auto-fill and image-to-prompt auto-generation.
 * With `onAsk` it talks to the real agent; without it, shows a canned reply before the agent is saved.
 */
export function TelegramPreview({
  name,
  avatar,
  commands = [],
  modelSlug = null,
  onAsk,
  note,
}: {
  name: string;
  avatar: string | null;
  commands?: AgentCommand[];
  modelSlug?: string | null;
  onAsk?: (
    history: { role: "user" | "assistant"; content: string }[],
    message: string,
  ) => Promise<{ ok: true; reply: string; imageBase64?: string; sources?: CitationSource[]; webMedia?: WebMediaPayload; agentic?: AgenticPayload; ms?: number } | { ok: false; message: string }>;
  note?: string;
}) {
  const title = name || "Your AI Agent";
  const [msgs, setMsgs] = React.useState<Msg[]>(() => [GREETING(title)]);
  const [activeCite, setActiveCite] = React.useState<Record<number, number | null>>({});
  const [draft, setDraft] = React.useState("");
  const [attachedImg, setAttachedImg] = React.useState<string | null>(null);
  const [showSlash, setShowSlash] = React.useState(false);
  const [autoFilling, setAutoFilling] = React.useState(false);
  const [typing, setTyping] = React.useState(false);
  const logRef = React.useRef<HTMLDivElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const timer = React.useRef<number>(0);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  React.useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [msgs, typing]);

  const menuCommands = React.useMemo(() => {
    const merged: AgentCommand[] = [];
    const seen = new Set<string>();
    for (const c of [...commands, ...DEFAULT_PREVIEW_COMMANDS]) {
      const key = c.command.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(c);
    }
    return merged;
  }, [commands]);

  const slashQuery = draft.startsWith("/") && !draft.includes(" ") ? draft.slice(1).toLowerCase() : null;
  const visibleCommands = React.useMemo(() => {
    if (!showSlash && slashQuery === null) return [];
    const q = slashQuery ?? "";
    return menuCommands.filter((c) => !q || c.command.includes(q) || c.description.toLowerCase().includes(q)).slice(0, 7);
  }, [menuCommands, showSlash, slashQuery]);

  async function pickPhoto(file: File) {
    try {
      const bmp = await createImageBitmap(file);
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
      setAttachedImg(canvas.toDataURL("image/jpeg", 0.86));
    } catch {
      // Ignore unreadable image
    }
  }

  async function selectSlashCommand(c: AgentCommand) {
    setShowSlash(false);
    const spec = getCommandAutoFill(c.command, c.kind, c.instruction, c.description);
    if (!attachedImg) {
      setDraft(`/${c.command} ${spec.defaultPrompt}`);
      return;
    }
    setAutoFilling(true);
    setDraft(`/${c.command} Reading image to auto-fill prompt...`);
    try {
      const r = await api<{ prompt: string }>("/api/v1/ai/autofill-command", {
        body: {
          command: c.command,
          kind: c.kind,
          description: c.description,
          instruction: c.instruction,
          image: attachedImg,
          modelSlug: modelSlug ?? undefined,
        },
      });
      setDraft(`/${c.command} ${r.ok && r.data.prompt ? r.data.prompt : spec.defaultPrompt}`);
    } catch {
      setDraft(`/${c.command} ${spec.defaultPrompt}`);
    } finally {
      setAutoFilling(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || typing || autoFilling) return;
    setShowSlash(false);
    const time = nowTime();
    const imgToSend = attachedImg;
    const history = msgs.filter((m) => !m.error && m.id !== 1).map((m) => ({ role: m.from === "user" ? ("user" as const) : ("assistant" as const), content: m.text }));
    setMsgs((m) => [...m, { id: Date.now(), from: "user", text: text.slice(0, 600), image: imgToSend ?? undefined, time }]);
    setDraft("");
    setAttachedImg(null);
    setTyping(true);
    if (!onAsk) {
      timer.current = window.setTimeout(() => {
        setTyping(false);
        setMsgs((m) => [...m, { id: Date.now() + 1, from: "bot", text: "Save this agent and pick a model to get real answers here.", time }]);
      }, 900);
      return;
    }
    const r = await onAsk(history, text);
    setTyping(false);
    setMsgs((m) => [
      ...m,
      r.ok
        ? {
            id: Date.now() + 1,
            from: "bot",
            text: r.reply,
            time: nowTime(),
            image: r.imageBase64 ? `data:${sniffMime(r.imageBase64)};base64,${r.imageBase64}` : undefined,
            sources: r.sources?.length ? r.sources : undefined,
            webMedia: r.webMedia,
            agentic: r.agentic,
            ms: r.ms,
          }
        : { id: Date.now() + 1, from: "bot", text: r.message, time: nowTime(), error: true },
    ]);
  }

  const avatarEl = (className?: string) => (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-primary/25 text-lavender", className)} aria-hidden>
      {avatar ? <img src={avatar} alt="" className="size-full object-cover" /> : <Bot className="size-[58%]" />}
    </span>
  );

  return (
    <Card className="flex min-h-0 flex-col p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <IconTile tone="info" size="md"><Send /></IconTile>
          <div>
            <h3 className="text-lg font-bold leading-tight">Telegram Preview</h3>
            <p className="text-sm text-muted">Type / for auto-fill prompts or attach a photo to generate one.</p>
          </div>
        </div>
        <Badge tone={onAsk ? "success" : "primary"} dot={Boolean(onAsk)} className="rounded-full">{onAsk ? "Live Preview" : "Preview"}</Badge>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface-2/70">
        <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
          <ArrowLeft className="size-5 text-muted" aria-hidden />
          {avatarEl("size-9")}
          <div className="min-w-0 flex-1 leading-tight"><p className="truncate font-bold">{title}</p><p className="text-xs text-muted">bot</p></div>
          <MoreVertical className="size-5 text-muted" aria-hidden />
        </div>

        <div ref={logRef} className="rn-chat-log h-[340px] space-y-2.5 overflow-y-auto overscroll-contain px-3 py-3" role="log" aria-label="Conversation preview" aria-live="polite">
          <p className="mx-auto w-fit rounded-full bg-foreground/10 px-3 py-0.5 text-xs text-muted">Today</p>
          {msgs.map((m) => {
            const activeIdx = activeCite[m.id] ?? null;
            return (
              <div key={m.id} className={cn("flex items-end gap-2", m.from === "user" && "justify-end")}>
                {m.from === "bot" && avatarEl("size-7")}
                <div className={cn("max-w-[84%] rounded-2xl px-3 py-2 text-sm", m.from === "user" ? "btn-primary-bg rounded-br-sm text-white" : m.error ? "rounded-bl-sm bg-danger/10 text-bad ring-1 ring-danger/40" : "rounded-bl-sm bg-surface text-foreground ring-1 ring-border")}>
                  {m.image && <img src={m.image} alt={m.text || "Generated image"} className="mb-1.5 h-auto max-h-64 w-full rounded-lg object-contain" />}
                  {m.from === "bot" && !m.error && m.agentic && (
                    <AgenticActivityPanel steps={m.agentic.steps} quotes={m.agentic.marketQuotes} variant="telegram" />
                  )}
                  {(m.text || !m.image) && (
                    m.from === "bot" && !m.error ? (
                      <>
                        {m.text.length > 260 && (
                          <div className="mb-1 flex justify-end">
                            <CopyBubbleButton text={m.text} tone="assistant" label="Copy response" />
                          </div>
                        )}
                        <CitedText
                          text={m.text}
                          sources={m.sources}
                          activeIndex={activeIdx}
                          onSelect={(idx) => setActiveCite((prev) => ({ ...prev, [m.id]: prev[m.id] === idx ? null : idx }))}
                          variant="telegram"
                        />
                      </>
                    ) : m.from === "user" ? (
                      <div className="flex items-start gap-2">
                        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{m.text}</p>
                        <CopyBubbleButton text={m.text} tone="user" label="Copy query" />
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    )
                  )}
                  {m.from === "bot" && !m.error && (
                    <MessageLinkPreviews text={m.text} sources={m.sources} webMedia={m.webMedia} variant="telegram" />
                  )}
                  {m.from === "bot" && !m.error && (m.webMedia || m.sources?.some((s) => s.sourceUrl)) && (
                    <WebMediaPanel media={m.webMedia} sources={m.sources} variant="telegram" />
                  )}
                  {m.from === "bot" && m.sources && m.sources.length > 0 && (
                    <SourcesPanel
                      text={m.text}
                      sources={m.sources}
                      activeIndex={activeIdx}
                      onSelect={(idx) => setActiveCite((prev) => ({ ...prev, [m.id]: idx }))}
                      variant="telegram"
                    />
                  )}
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    {m.from === "bot" && m.text ? (
                      <CopyBubbleButton text={m.text} tone="assistant" label="Copy response" />
                    ) : (
                      <span />
                    )}
                    <p className={cn("text-right text-[10px]", m.from === "user" ? "text-white/70" : "text-muted")}>
                      {m.ms !== undefined ? `${(m.ms / 1000).toFixed(1)}s · ` : ""}{m.time}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
          {typing && (
            <div className="flex items-end gap-2" aria-label="The agent is typing">
              {avatarEl("size-7")}
              <div className="flex gap-1 rounded-2xl rounded-bl-sm bg-surface px-3 py-3 ring-1 ring-border" aria-hidden>
                {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-pulse rounded-full bg-muted" style={{ animationDelay: `${i * 160}ms` }} />)}
              </div>
            </div>
          )}
        </div>

        {/* Slash command auto-fill popover */}
        {visibleCommands.length > 0 && (
          <div className="border-t border-border bg-surface/95 p-1.5 shadow-lg backdrop-blur">
            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted">
              {attachedImg ? "✨ Select command — LLM will read your photo & auto-fill" : "✨ Select command to auto-fill prompt"}
            </p>
            <ul className="max-h-44 space-y-0.5 overflow-y-auto">
              {visibleCommands.map((c) => (
                <li key={c.command}>
                  <button
                    type="button"
                    onClick={() => void selectSlashCommand(c)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-primary/15"
                  >
                    <span className="font-bold text-lavender">/{c.command}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">{c.description}</span>
                    <Sparkles className="size-3 shrink-0 text-lavender/80" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Attached photo bar */}
        {attachedImg && (
          <div className="flex items-center gap-2 border-t border-border bg-surface/90 px-2.5 py-1.5 text-xs">
            <img src={attachedImg} alt="Attached preview" className="size-8 rounded object-cover ring-1 ring-border" />
            <span className="min-w-0 flex-1 truncate text-foreground/85">Photo attached — tap a /command to auto-fill from image</span>
            <button
              type="button"
              disabled={autoFilling}
              onClick={() => void selectSlashCommand(menuCommands.find((c) => c.command === "describe") ?? DEFAULT_PREVIEW_COMMANDS[0]!)}
              className="inline-flex items-center gap-1 rounded-md border border-lavender/50 bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-lavender hover:bg-primary/25"
            >
              {autoFilling ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Sparkles className="size-3" aria-hidden />}/describe
            </button>
            <button type="button" aria-label="Remove attached photo" onClick={() => setAttachedImg(null)} className="text-muted hover:text-bad">
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}

        <form onSubmit={send} className="flex items-center gap-1.5 border-t border-border p-2.5">
          <button
            type="button"
            aria-label="Open slash commands"
            title="Slash commands (auto-fill prompts)"
            onClick={() => setShowSlash((v) => !v)}
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg border text-xs font-bold transition",
              showSlash ? "border-lavender bg-primary/20 text-lavender" : "border-border text-muted hover:border-lavender/50 hover:text-foreground",
            )}
          >
            <Slash className="size-3.5" aria-hidden />
          </button>
          <input
            aria-label="Type a message to preview"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={600}
            disabled={autoFilling}
            placeholder="Type / for auto-fill, /describe, /ocr, /stock..."
            className="h-9 min-w-0 flex-1 bg-transparent text-sm placeholder:text-muted focus:outline-none"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickPhoto(f); e.target.value = ""; }}
          />
          <button
            type="button"
            aria-label="Attach photo for image auto-fill"
            title="Attach a photo to auto-fill /describe, /ocr, /thumbnail..."
            onClick={() => fileInputRef.current?.click()}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-foreground/10 hover:text-foreground"
          >
            <Paperclip className="size-4" aria-hidden />
          </button>
          <button type="submit" aria-label="Send" disabled={!draft.trim() || typing || autoFilling} className="btn-primary-bg grid size-9 shrink-0 place-items-center rounded-full text-white transition disabled:opacity-50">
            {autoFilling ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
          </button>
        </form>
      </div>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </Card>
  );
}
