"use client";
/* The generated image is a base64 data URL, which next/image cannot optimise. */
/* eslint-disable @next/next/no-img-element */
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bot,
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  Eraser,
  FastForward,
  Globe,
  ImagePlus,
  LayoutTemplate,
  Loader2,
  Slash,
  Sparkles,
  TrendingUp,
  User,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import * as React from "react";
import type { CitationSource, RetrievalMode } from "@backend/server/ai/citations";
import { ALL_SLASH_COMMAND_SUGGESTIONS, getCommandAutoFill, type CommandAutoFillSpec } from "@backend/server/ai/command-autofill";
import type { AgenticPayload, AgenticStepEvent } from "@backend/server/ai/market-data-types";
import {
  DESIGN_ASPECTS,
  DESIGN_STYLES,
  type DesignAspect,
} from "@backend/server/ai/design-prompts";
import {
  executionMode,
  PLAYGROUND_TOKEN_OPTIONS,
  recommendedMaxTokens,
  supportsImageInput,
  supportsReferenceImage,
  type ModelDto,
} from "@backend/server/ai/model-catalog";
import type { SearchProviderChoice, SearchProviderDto, WebMediaPayload } from "@backend/server/ai/web-search-types";
import type { SessionUser } from "@backend/server/services/session";
import { AgenticActivityPanel } from "@/components/ai/agentic-activity-panel";
import { AgenticTemplateModal } from "@/components/ai/agentic-template-picker";
import { CitedText, MessageLinkPreviews, SourcesPanel } from "@/components/ai/citations-panel";
import { CopyBubbleButton } from "@/components/ai/copy-bubble-button";
import { ImageResult } from "@/components/ai/image-result";
import { PromptTemplateModal } from "@/components/ai/prompt-template-picker";
import { ProviderMark } from "@/components/ai/provider-mark";
import { WebMediaPanel } from "@/components/ai/web-media-panel";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/choice";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { AGENT_TEMPLATES, findAgentTemplate, type AgentTemplate } from "@/lib/agent-templates";
import { api } from "@/lib/api-client";
import { initialsOf } from "@/lib/initials";
import { formatTokens } from "@/lib/model-format";
import { PLAYGROUND_PROMPT_TEMPLATES, type SystemPromptTemplate } from "@/lib/prompt-templates";
import { cn } from "@/lib/utils";

interface Usage { promptTokens: number; completionTokens: number; totalTokens: number }
type RunResult =
  | { kind: "chat"; text: string; thinking?: string; thinkingMs?: number; usage: Usage; ms: number; sources?: CitationSource[]; retrieval?: RetrievalMode; webMedia?: WebMediaPayload; agentic?: AgenticPayload; modelUsed?: string }
  | { kind: "embedding"; dimensions: number; preview: number[]; norm: number; usage: Usage; ms: number }
  | { kind: "image"; imageBase64: string; revisedPrompt?: string; modelUsed?: string; ms: number }
  | { kind: "decision"; probability: number; ms: number };

interface Turn {
  id: number;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  thinkingMs?: number;
  thinkingActive?: boolean;
  usedThinking?: boolean;
  skippedThinking?: boolean;
  image?: string;
  meta?: string;
  sources?: CitationSource[];
  retrieval?: RetrievalMode;
  webMedia?: WebMediaPayload;
  agenticSteps?: AgenticStepEvent[];
  agentic?: AgenticPayload;
  streaming?: boolean;
  providerKey?: string;
  providerName?: string;
  modelName?: string;
}

interface ActiveStreamMeta {
  botTurnId: number;
  prevTurns: Turn[];
  historyPayload: Turn[];
  userContent: string;
  attached?: string;
  startedAt: number;
  accThinking: string;
  model: ModelDto;
}

export interface PlaygroundCollection { id: string; name: string; documents: number }
export type PlaygroundUser = Pick<SessionUser, "name" | "initials" | "avatarUrl" | "demo">;

const MODE_LABEL = { chat: "Chat", embedding: "Embeddings", image: "Image generation", decision: "Decision" } as const;

const RETRIEVAL_META: Record<RetrievalMode, string> = {
  hybrid: "hybrid RAG",
  vector: "vector RAG",
  keyword: "keyword RAG",
  overview: "document RAG",
  agent: "agent knowledge",
  web: "open web search",
  none: "no KB match",
};

const QUICK_PLAYGROUND_TEMPLATE_IDS = [
  "pg-nse-bse-mse-broker",
  "pg-real-estate-land-broker",
  "pg-senior-engineer",
  "pg-research-analyst",
] as const;

const QUICK_AGENTIC_TEMPLATE_IDS = [
  "stock-market-broker",
  "real-estate-land-broker",
  "student-exam-researcher",
  "commodities-forex-crypto",
  "sports-live-analyst",
  "gaming-esports-intel",
] as const;

export function Playground({
  models,
  initialSlug,
  initialTemplateId,
  collections = [],
  user,
  searchProviders = [],
}: {
  models: ModelDto[];
  initialSlug?: string;
  initialTemplateId?: string;
  collections?: PlaygroundCollection[];
  user?: PlaygroundUser;
  searchProviders?: SearchProviderDto[];
}) {
  const bootTemplate = React.useMemo(() => findAgentTemplate(initialTemplateId) ?? null, [initialTemplateId]);
  const [avatarFailed, setAvatarFailed] = React.useState(false);
  React.useEffect(() => { setAvatarFailed(false); }, [user?.avatarUrl, user?.demo]);
  const [kb, setKb] = React.useState<string[]>([]);
  const [image, setImage] = React.useState<string | null>(null);
  const [thinking, setThinking] = React.useState(false);
  const [webSearch, setWebSearch] = React.useState(() => Boolean(bootTemplate?.isAgentic || bootTemplate?.tools?.autoSearch));
  const [agenticMode, setAgenticMode] = React.useState(() => Boolean(bootTemplate?.isAgentic || bootTemplate?.tools?.autoSearch));
  const [marketData, setMarketData] = React.useState(() => Boolean(bootTemplate?.tools?.marketData));
  const [searchProvider, setSearchProvider] = React.useState<SearchProviderChoice>("auto");
  const activeSearchProvider = searchProviders.find((p) => p.slug === searchProvider);
  // Default model comes directly from Supabase `public.ai_models` ordering (`sort_order`, `is_featured`).
  const [slug, setSlug] = React.useState(() => {
    if (initialSlug && models.some((m) => m.slug === initialSlug)) return initialSlug;
    if (bootTemplate?.modelSlug && models.some((m) => m.slug === bootTemplate.modelSlug)) return bootTemplate.modelSlug;
    return (models.find((m) => m.isFeatured && executionMode(m) === "chat") ?? models.find((m) => executionMode(m) === "chat") ?? models[0])?.slug ?? "";
  });
  const model = models.find((m) => m.slug === slug);
  const mode = model ? executionMode(model) : "chat";
  const canAttachImage = model ? supportsImageInput(model) : false;

  const [activeAgentTemplate, setActiveAgentTemplate] = React.useState<AgentTemplate | null>(bootTemplate);
  const [agentTemplateModalOpen, setAgentTemplateModalOpen] = React.useState(false);
  const [system, setSystem] = React.useState(() => bootTemplate?.instructions ?? "");
  const [activeTemplateName, setActiveTemplateName] = React.useState<string | null>(() => bootTemplate?.name ?? null);
  const [templateModalOpen, setTemplateModalOpen] = React.useState(false);
  const [temperature, setTemperature] = React.useState(() => bootTemplate?.temperature ?? model?.defaultTemperature ?? 0.5);
  const [maxTokens, setMaxTokens] = React.useState(() => String(model ? recommendedMaxTokens(model, false) : 2048));
  const [autoTokenScaled, setAutoTokenScaled] = React.useState(false);
  const savedFastMaxTokensRef = React.useRef<string>(String(model ? recommendedMaxTokens(model, false) : 2048));
  const pendingTempOverrideRef = React.useRef<number | null>(bootTemplate?.temperature ?? null);

  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [activeCite, setActiveCite] = React.useState<Record<number, number | null>>({});
  const [openThinking, setOpenThinking] = React.useState<Record<number, boolean>>({});
  const [draft, setDraft] = React.useState("");
  const [text, setText] = React.useState("");
  const [inputType, setInputType] = React.useState<"query" | "passage">("query");
  const [prompt, setPrompt] = React.useState("");
  const [refImages, setRefImages] = React.useState<string[]>([]);
  const [imageAspect, setImageAspect] = React.useState<DesignAspect>("16:9");
  const [imageStyle, setImageStyle] = React.useState<string>("");
  const [remixMode, setRemixMode] = React.useState(false);
  const refInputRef = React.useRef<HTMLInputElement>(null);
  const [question, setQuestion] = React.useState("");
  const canRefImage = model ? supportsReferenceImage(model) : false;
  const [fe, setFe] = React.useState<{ prompt?: string; text?: string; question?: string }>({});
  const [busy, setBusy] = React.useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = React.useState(false);
  const [autoFilling, setAutoFilling] = React.useState(false);
  const [error, setError] = React.useState<string>();
  const [result, setResult] = React.useState<RunResult | null>(null);
  const [thinkingClock, setThinkingClock] = React.useState<number>(() => Date.now());

  const endRef = React.useRef<HTMLDivElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const activeStreamRef = React.useRef<ActiveStreamMeta | null>(null);
  const skipTargetRef = React.useRef<number | null>(null);

  const hasActiveThinking = turns.some((t) => t.thinkingActive && t.streaming);

  React.useEffect(() => {
    if (!hasActiveThinking) return;
    setThinkingClock(Date.now());
    const id = window.setInterval(() => setThinkingClock(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [hasActiveThinking]);

  React.useEffect(() => () => { abortRef.current?.abort(); }, []);
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [turns, busy]);

  // Switching model starts a clean session and dynamically applies the model's defaults.
  React.useEffect(() => {
    abortRef.current?.abort();
    activeStreamRef.current = null;
    skipTargetRef.current = null;
    setTurns([]);
    setResult(null);
    setError(undefined);
    setImage(null);
    setThinking(false);
    setAutoTokenScaled(false);
    setActiveCite({});
    setOpenThinking({});
    setBusy(false);
    const m = models.find((x) => x.slug === slug);
    if (m) {
      if (pendingTempOverrideRef.current !== null) {
        setTemperature(pendingTempOverrideRef.current);
        pendingTempOverrideRef.current = null;
      } else {
        setTemperature(m.defaultTemperature);
      }
      const baseTokens = String(recommendedMaxTokens(m, false));
      savedFastMaxTokensRef.current = baseTokens;
      setMaxTokens(baseTokens);
    }
  }, [slug, models]);

  /** Dynamically scales Max tokens up for Deep Thinking and restores fast-mode tokens when turned off. */
  function handleThinkingToggle(on: boolean) {
    setThinking(on);
    if (!model) return;
    if (on) {
      savedFastMaxTokensRef.current = maxTokens;
      const optimal = recommendedMaxTokens(model, true);
      if (Number(maxTokens) < optimal) {
        setMaxTokens(String(optimal));
        setAutoTokenScaled(true);
      } else {
        setAutoTokenScaled(false);
      }
    } else {
      const restored = savedFastMaxTokensRef.current || String(recommendedMaxTokens(model, false));
      setMaxTokens(restored);
      setAutoTokenScaled(false);
    }
  }

  function applyPromptTemplate(tpl: SystemPromptTemplate) {
    setActiveAgentTemplate(null);
    setSystem(tpl.prompt);
    setActiveTemplateName(tpl.name);
    if (tpl.recommendedTemperature !== undefined) {
      setTemperature(tpl.recommendedTemperature);
    }
    if (tpl.recommendWebSearch) {
      setWebSearch(true);
      setAgenticMode(true);
    }
    if (tpl.recommendMarketData) {
      setMarketData(true);
    }
  }

  function applyAgentTemplate(tpl: AgentTemplate) {
    abortRef.current?.abort();
    activeStreamRef.current = null;
    setBusy(false);
    setTurns([]);
    setError(undefined);
    setActiveAgentTemplate(tpl);
    setSystem(tpl.instructions);
    setActiveTemplateName(tpl.name);
    setTemperature(tpl.temperature);
    const wantsAuto = Boolean(tpl.isAgentic || tpl.tools?.autoSearch);
    setAgenticMode(wantsAuto);
    setWebSearch(wantsAuto);
    setMarketData(Boolean(tpl.tools?.marketData));
    if (tpl.modelSlug && models.some((m) => m.slug === tpl.modelSlug) && tpl.modelSlug !== slug) {
      pendingTempOverrideRef.current = tpl.temperature;
      setSlug(tpl.modelSlug);
    }
  }

  const quickAgenticTemplates = React.useMemo(
    () => QUICK_AGENTIC_TEMPLATE_IDS.map((id) => AGENT_TEMPLATES.find((t) => t.id === id)).filter((t): t is AgentTemplate => Boolean(t)),
    [],
  );

  const quickTemplates = React.useMemo(
    () => QUICK_PLAYGROUND_TEMPLATE_IDS.map((id) => PLAYGROUND_PROMPT_TEMPLATES.find((t) => t.id === id)).filter((t): t is SystemPromptTemplate => Boolean(t)),
    [],
  );

  const tokenOptions = React.useMemo(() => {
    const cap = model?.maxOutputTokens && model.maxOutputTokens > 0
      ? Math.min(model.maxOutputTokens, 16384)
      : 16384;
    const set = new Set<number>(PLAYGROUND_TOKEN_OPTIONS.filter((v) => v <= cap));
    if (model?.defaultMaxTokens) set.add(Math.min(cap, model.defaultMaxTokens));
    const cur = Number(maxTokens);
    if (Number.isFinite(cur) && cur > 0) set.add(cur);
    return Array.from(set).sort((a, b) => a - b);
  }, [model, maxTokens]);

  async function run(body: Record<string, unknown>) {
    setBusy(true); setError(undefined);
    const r = await api<RunResult>("/api/v1/ai/run", { body });
    setBusy(false);
    if (!r.ok) { setError(r.message); return null; }
    return r.data;
  }

  async function executeChatStream(params: {
    activeModel: ModelDto;
    prevTurns: Turn[];
    historyPayload: Turn[];
    userContent: string;
    botTurnId: number;
    attached?: string;
    useThinking: boolean;
    overrideMaxTokens?: number;
    priorThinking?: string;
    skippedFromMs?: number;
  }) {
    const {
      activeModel,
      prevTurns,
      historyPayload,
      userContent,
      botTurnId,
      attached,
      useThinking,
      overrideMaxTokens,
      priorThinking,
      skippedFromMs,
    } = params;

    const ac = new AbortController();
    abortRef.current = ac;
    const startedAt = Date.now();
    activeStreamRef.current = {
      botTurnId,
      prevTurns,
      historyPayload,
      userContent,
      attached,
      startedAt,
      accThinking: priorThinking ?? "",
      model: activeModel,
    };

    const effectiveMaxTokens = overrideMaxTokens ?? (
      useThinking
        ? Math.max(Number(maxTokens) || 2048, recommendedMaxTokens(activeModel, true))
        : (Number(maxTokens) || activeModel.defaultMaxTokens || 2048)
    );

    const reqBody = {
      kind: "chat",
      model: activeModel.slug,
      system: system.trim() || undefined,
      messages: historyPayload.map(({ role, content: c }) => ({ role, content: c })),
      temperature,
      maxTokens: effectiveMaxTokens,
      thinking: useThinking,
      webSearch,
      agenticMode,
      marketData,
      ...(activeAgentTemplate?.category ? { agentCategory: activeAgentTemplate.category } : {}),
      ...(webSearch || agenticMode ? { searchProvider } : {}),
      stream: true,
      ...(kb.length ? { collectionIds: kb } : {}),
      ...(attached ? { image: attached } : {}),
    };

    const patchBot = (patch: Partial<Turn>) => {
      setTurns((prev) => prev.map((t) => (t.id === botTurnId ? { ...t, ...patch } : t)));
    };

    try {
      const res = await fetch("/api/v1/ai/run", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify(reqBody),
        signal: ac.signal,
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message ?? "Request failed.");
      }

      // Fallback if proxy/route returned plain JSON instead of SSE stream.
      if (!contentType.includes("text/event-stream") || !res.body) {
        const j = await res.json();
        const r = j.data as Extract<RunResult, { kind: "chat" }>;
        const modeTag = skippedFromMs ? "skipped thinking" : useThinking ? "deep thinking" : undefined;
        patchBot({
          content: r.text,
          thinking: r.thinking ?? priorThinking,
          thinkingMs: r.thinkingMs ?? skippedFromMs,
          thinkingActive: false,
          streaming: false,
          meta: `${(r.ms / 1000).toFixed(1)}s \u2022 ${r.usage.totalTokens || "?"} tokens${modeTag ? ` \u2022 ${modeTag}` : ""}${r.retrieval ? ` \u2022 ${RETRIEVAL_META[r.retrieval]}` : ""}`,
          sources: r.sources?.length ? r.sources : undefined,
          retrieval: r.retrieval,
          webMedia: r.webMedia,
          agentic: r.agentic,
        });
        setBusy(false);
        activeStreamRef.current = null;
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let acc = "";
      let accThinking = priorThinking ?? "";
      let thinkingStartedAt: number | null = useThinking ? startedAt : null;
      let thinkingDurationMs: number | undefined = skippedFromMs;
      let currentEvent = "message";
      let streamSources: CitationSource[] | undefined;
      let streamRetrieval: RetrievalMode | undefined;
      let streamMedia: WebMediaPayload | undefined;
      let streamAgentic: AgenticPayload | undefined;
      let liveAgentSteps: AgenticStepEvent[] = [];
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).trimEnd();
          buf = buf.slice(nl + 1);
          nl = buf.indexOf("\n");
          if (!line) { currentEvent = "message"; continue; }
          if (line.startsWith(":")) continue; // SSE keepalive heartbeat comment
          if (line.startsWith("event:")) { currentEvent = line.slice(6).trim(); continue; }
          if (!line.startsWith("data:")) continue;
          let payload: Record<string, unknown>;
          try { payload = JSON.parse(line.slice(5).trim()) as Record<string, unknown>; } catch { continue; }

          if (currentEvent === "agent_step") {
            const stepEv = payload as unknown as AgenticStepEvent;
            const idx = liveAgentSteps.findIndex((x) => x.id === stepEv.id);
            liveAgentSteps = idx === -1 ? [...liveAgentSteps, stepEv] : liveAgentSteps.map((x, i) => (i === idx ? stepEv : x));
            patchBot({ agenticSteps: liveAgentSteps });
          } else if (currentEvent === "agentic") {
            streamAgentic = payload as unknown as AgenticPayload;
            liveAgentSteps = streamAgentic.steps ?? liveAgentSteps;
            patchBot({ agentic: streamAgentic, agenticSteps: liveAgentSteps });
          } else if (currentEvent === "sources") {
            const s = (payload.sources as CitationSource[] | undefined) ?? [];
            streamRetrieval = payload.retrieval as RetrievalMode | undefined;
            streamSources = s.length ? s : undefined;
            patchBot({ sources: streamSources, retrieval: streamRetrieval });
          } else if (currentEvent === "media") {
            streamMedia = payload as unknown as WebMediaPayload;
            patchBot({ webMedia: streamMedia });
          } else if (currentEvent === "thinking") {
            const chunk = typeof payload.text === "string" ? payload.text : "";
            if (chunk) {
              if (thinkingStartedAt === null) thinkingStartedAt = Date.now();
              accThinking += chunk;
              if (activeStreamRef.current?.botTurnId === botTurnId) {
                activeStreamRef.current.accThinking = accThinking;
              }
              patchBot({ thinking: accThinking, thinkingActive: true, usedThinking: true, streaming: true });
            }
          } else if (currentEvent === "delta") {
            const chunk = typeof payload.text === "string" ? payload.text : "";
            if (chunk) {
              if (thinkingStartedAt !== null && thinkingDurationMs === undefined) {
                thinkingDurationMs = Math.max(100, Date.now() - thinkingStartedAt);
              }
              acc += chunk;
              patchBot({
                content: acc,
                thinkingActive: false,
                ...(thinkingDurationMs !== undefined ? { thinkingMs: thinkingDurationMs } : {}),
                streaming: true,
              });
            }
          } else if (currentEvent === "done") {
            finished = true;
            const finalText = typeof payload.text === "string" ? payload.text : acc;
            const finalThinking = typeof payload.thinking === "string" ? payload.thinking : (accThinking || undefined);
            const finalThinkingMs = typeof payload.thinkingMs === "number" ? payload.thinkingMs : thinkingDurationMs;
            const ms = Number(payload.ms ?? (Date.now() - startedAt));
            const usage = (payload.usage as Usage | undefined) ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
            const finalSources = (payload.sources as CitationSource[] | undefined) ?? streamSources;
            const finalRetrieval = (payload.retrieval as RetrievalMode | undefined) ?? streamRetrieval;
            const finalMedia = (payload.webMedia as WebMediaPayload | undefined) ?? streamMedia;
            const finalAgentic = (payload.agentic as AgenticPayload | undefined) ?? streamAgentic;
            const modeTag = skippedFromMs ? "skipped thinking" : useThinking ? "deep thinking" : undefined;
            const marketTag = finalAgentic?.marketQuotes?.length ? `${finalAgentic.marketQuotes.length} live quotes` : undefined;
            patchBot({
              content: finalText,
              thinking: finalThinking,
              thinkingMs: finalThinkingMs,
              thinkingActive: false,
              streaming: false,
              sources: finalSources?.length ? finalSources : undefined,
              retrieval: finalRetrieval,
              webMedia: finalMedia,
              agentic: finalAgentic,
              agenticSteps: finalAgentic?.steps ?? (liveAgentSteps.length ? liveAgentSteps : undefined),
              meta: `${(ms / 1000).toFixed(1)}s \u2022 ${usage.totalTokens || "?"} tokens${modeTag ? ` \u2022 ${modeTag}` : ""}${marketTag ? ` \u2022 ${marketTag}` : ""}${finalRetrieval ? ` \u2022 ${RETRIEVAL_META[finalRetrieval]}` : ""}`,
            });
          } else if (currentEvent === "error") {
            throw new Error(typeof payload.message === "string" ? payload.message : "The model returned an error.");
          }
        }
      }

      if (!finished) {
        if (skipTargetRef.current === botTurnId) return;
        if (!acc.trim()) throw new Error("The stream ended before an answer was received. Try again.");
        patchBot({ content: acc, thinkingActive: false, streaming: false });
      }
      if (abortRef.current === ac) abortRef.current = null;
      if (activeStreamRef.current?.botTurnId === botTurnId) activeStreamRef.current = null;
      setBusy(false);
    } catch (err) {
      // If user clicked "Skip thinking", suppress abort errors cleanly; skipThinking() owns the retry stream.
      if (skipTargetRef.current === botTurnId) {
        skipTargetRef.current = null;
        return;
      }
      if (ac.signal.aborted) {
        setBusy(false);
        return;
      }
      setBusy(false);
      activeStreamRef.current = null;
      setError(err instanceof Error ? err.message : "Network error. Please try again.");
      setTurns(prevTurns);
      setDraft(userContent);
      if (attached) setImage(attached);
    }
  }

  /** Immediately cancels the active Deep Thinking pass and streams a fast, detailed direct answer instead. */
  async function skipThinking(turnId: number) {
    const active = activeStreamRef.current;
    if (!active || active.botTurnId !== turnId) return;
    const elapsedMs = Math.max(100, Date.now() - active.startedAt);
    const savedThinking = active.accThinking;
    skipTargetRef.current = turnId;
    abortRef.current?.abort();

    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? {
              ...t,
              thinking: savedThinking || undefined,
              thinkingMs: elapsedMs,
              thinkingActive: false,
              skippedThinking: true,
              streaming: true,
            }
          : t,
      ),
    );

    const fastTokens = Math.min(4096, Math.max(Number(savedFastMaxTokensRef.current) || 2048, 2048));
    await executeChatStream({
      activeModel: active.model,
      prevTurns: active.prevTurns,
      historyPayload: active.historyPayload,
      userContent: active.userContent,
      botTurnId: turnId,
      attached: active.attached,
      useThinking: false,
      overrideMaxTokens: fastTokens,
      priorThinking: savedThinking || undefined,
      skippedFromMs: elapsedMs,
    });
  }

  async function submitPromptText(rawText: string) {
    const content = rawText.trim();
    if (!content || busy || !model) return;
    if (model.slug === "paligemma" && !image) return setError("Attach an image first. PaliGemma describes pictures.");

    const userTurnId = Date.now();
    const botTurnId = userTurnId + 1;
    const attached = image ?? undefined;
    const useThinking = Boolean(thinking && model.isThinking);
    const prevTurns = turns;
    const historyPayload: Turn[] = [...prevTurns, { id: userTurnId, role: "user", content, image: attached }];

    setTurns([
      ...historyPayload,
      {
        id: botTurnId,
        role: "assistant",
        content: "",
        streaming: true,
        usedThinking: useThinking,
        thinkingActive: useThinking,
        providerKey: model.providerKey,
        providerName: model.providerName,
        modelName: activeAgentTemplate ? `${activeAgentTemplate.name} · ${model.name}` : model.name,
      },
    ]);
    setDraft("");
    setImage(null);
    setBusy(true);
    setError(undefined);

    await executeChatStream({
      activeModel: model,
      prevTurns,
      historyPayload,
      userContent: content,
      botTurnId,
      attached,
      useThinking,
    });
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    await submitPromptText(draft);
  }

  /** Resizes an attached image crisply (up to 1024px JPEG for high-accuracy OCR & charts). */
  async function pickImage(file: File | undefined) {
    if (!file) return;
    setError(undefined);
    if (!file.type.startsWith("image/")) return setError("Choose an image file (PNG, JPG or WebP).");
    try {
      const bmp = await createImageBitmap(file);
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
      setImage(canvas.toDataURL("image/jpeg", 0.85));
    } catch { setError("We couldn't read that image. Try another file."); }
  }

  /** Adds 1-4 resized reference photos (up to 1024px JPEG) for photo-to-image thumbnail/banner/remix generation. */
  async function pickRefImages(files: FileList | null) {
    if (!files?.length) return;
    setError(undefined);
    const added: string[] = [];
    for (const file of Array.from(files).slice(0, 4 - refImages.length)) {
      if (!file.type.startsWith("image/")) {
        setError("Choose image files (PNG, JPG or WebP).");
        continue;
      }
      try {
        const bmp = await createImageBitmap(file);
        const maxDim = 1024;
        const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bmp.width * scale));
        canvas.height = Math.max(1, Math.round(bmp.height * scale));
        canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close();
        added.push(canvas.toDataURL("image/jpeg", 0.88));
      } catch {
        setError("Could not read one of the selected images.");
      }
    }
    if (added.length) setRefImages((prev) => [...prev, ...added].slice(0, 4));
  }

  const chatSlashCommands = React.useMemo<CommandAutoFillSpec[]>(() => {
    const out: CommandAutoFillSpec[] = [];
    const seen = new Set<string>();
    for (const c of activeAgentTemplate?.commands ?? []) {
      const spec = getCommandAutoFill(c.command, c.kind, c.instruction, c.description);
      if (seen.has(spec.command)) continue;
      seen.add(spec.command);
      out.push(spec);
    }
    for (const spec of ALL_SLASH_COMMAND_SUGGESTIONS) {
      if (seen.has(spec.command)) continue;
      seen.add(spec.command);
      out.push(spec);
    }
    return out;
  }, [activeAgentTemplate]);

  const chatSlashQuery = draft.startsWith("/") && !draft.includes(" ") ? draft.slice(1).toLowerCase() : null;
  const visibleChatSlash = React.useMemo(() => {
    if (!slashMenuOpen && chatSlashQuery === null) return [];
    const q = chatSlashQuery ?? "";
    return chatSlashCommands.filter((s) => !q || s.command.includes(q) || s.label.toLowerCase().includes(q)).slice(0, 8);
  }, [chatSlashCommands, slashMenuOpen, chatSlashQuery]);

  async function runAutoFillCommand(spec: CommandAutoFillSpec, target: "chat" | "image") {
    setSlashMenuOpen(false);
    const attached = target === "image" ? (refImages[0] ?? null) : image;
    const prefix = target === "chat" && (spec.kind === "market" || spec.kind === "brief" || spec.kind === "search") ? `/${spec.command} ` : "";

    if (!attached) {
      if (target === "image") {
        setPrompt(spec.defaultPrompt);
        setFe((s) => ({ ...s, prompt: undefined }));
      } else {
        setDraft(`${prefix}${spec.defaultPrompt}`);
      }
      return;
    }

    setAutoFilling(true);
    setError(undefined);
    try {
      const r = await api<{ prompt: string }>("/api/v1/ai/autofill-command", {
        body: {
          command: spec.command,
          kind: spec.kind,
          description: spec.label,
          image: attached,
          modelSlug: target === "chat" && model && supportsImageInput(model) ? model.slug : undefined,
        },
      });
      const filled = r.ok && r.data.prompt ? r.data.prompt : spec.defaultPrompt;
      if (target === "image") {
        setPrompt(filled);
        setFe((s) => ({ ...s, prompt: undefined }));
      } else {
        setDraft(`${prefix}${filled}`);
      }
    } catch {
      if (target === "image") setPrompt(spec.defaultPrompt);
      else setDraft(`${prefix}${spec.defaultPrompt}`);
    } finally {
      setAutoFilling(false);
    }
  }

  async function runOnce(e: React.FormEvent) {
    e.preventDefault();
    if (!model || busy) return;
    const found: typeof fe = {};
    if (mode === "image" && !prompt.trim()) found.prompt = "Describe the image you want.";
    if (mode !== "image" && !text.trim()) found.text = mode === "embedding" ? "Enter the text to embed." : "Enter the text to evaluate.";
    if (mode === "decision" && !question.trim()) found.question = "Enter a yes/no question.";
    setFe(found);
    if (Object.keys(found).length) { requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=\"true\"]")?.focus()); return; }
    setResult(null);
    const body = mode === "embedding" ? { kind: "embedding", model: model.slug, text, inputType }
      : mode === "image" ? {
          kind: "image",
          model: model.slug,
          prompt,
          ...(canRefImage && refImages.length ? { referenceImages: refImages } : {}),
          aspectRatio: imageAspect,
          ...(imageStyle ? { style: imageStyle } : {}),
          ...(remixMode && refImages.length ? { remix: true } : {}),
        }
      : { kind: "decision", model: model.slug, input: text, question };
    const r = await run(body);
    if (r) setResult(r);
  }

  if (!model) return <Card className="p-8 text-center text-muted">No models are available.</Card>;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
      <Card className="space-y-4 p-4">
        <Field label="Model" htmlFor="pg-model">
          <Select id="pg-model" value={slug} onChange={(e) => setSlug(e.target.value)}>
            {models.map((m) => <option key={m.slug} value={m.slug}>{m.name} ({m.providerName})</option>)}
          </Select>
        </Field>
        <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-2/70 p-3">
          <ProviderMark providerKey={model.providerKey} name={model.providerName} size="md" />
          <div className="min-w-0">
            <p className="truncate font-bold leading-tight">{model.name}</p>
            <p className="truncate text-xs text-muted">{model.providerName} &bull; {formatTokens(model.contextTokens)} context</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="primary" className="rounded-full">{MODE_LABEL[mode]}</Badge>
          {mode === "chat" && (
            <Badge tone={thinking ? "info" : "success"} className="rounded-full">
              {thinking ? <BrainCircuit className="size-3" aria-hidden /> : <Zap className="size-3" aria-hidden />}
              {thinking ? "Deep thinking" : "Fast streaming"}
            </Badge>
          )}
          {mode === "chat" && agenticMode && (
            <Badge tone="info" className="rounded-full">
              <Wand2 className="size-3" aria-hidden />
              Agentic
            </Badge>
          )}
          {mode === "chat" && marketData && (
            <Badge tone="success" className="rounded-full">
              <TrendingUp className="size-3" aria-hidden />
              NSE / BSE / MSE
            </Badge>
          )}
          {mode === "chat" && webSearch && !agenticMode && (
            <Badge tone="info" className="rounded-full">
              <Globe className="size-3" aria-hidden />
              Web search
            </Badge>
          )}
          {canAttachImage && <Badge tone="neutral" className="rounded-full">Vision</Badge>}
        </div>

        {mode === "chat" && (
          <>
            <div className="space-y-2 rounded-xl border border-lavender/35 bg-primary/10 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <Bot className="size-3.5 text-lavender" aria-hidden />
                  Agentic AI Templates
                </p>
                <button
                  type="button"
                  onClick={() => setAgentTemplateModalOpen(true)}
                  className="text-[11px] font-semibold text-lavender hover:underline"
                >
                  All {AGENT_TEMPLATES.length} &rarr;
                </button>
              </div>
              <p className="text-[11px] leading-snug text-muted">
                Load any Telegram Agentic template (Brokers, Land, Students, Sports, Gaming…) to test live right here.
              </p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick Agentic AI templates">
                {quickAgenticTemplates.map((tpl) => {
                  const active = activeAgentTemplate?.id === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyAgentTemplate(tpl)}
                      title={tpl.tagline}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition",
                        active
                          ? "border-lavender bg-primary/25 text-foreground"
                          : "border-border bg-surface/80 text-foreground/80 hover:border-lavender/60 hover:text-foreground",
                      )}
                    >
                      {tpl.name.replace(" (NSE / BSE / MSE)", " NSE/BSE").replace(" & Analyst", "").replace(" Intel Agent", "").replace(" & Study Agent", "")}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-border bg-surface-2/60 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold">
                    <Wand2 className="size-3.5 text-lavender" aria-hidden />
                    Autonomous Agentic Search
                  </p>
                  <p className="text-[11px] text-muted">
                    Auto-searches live web &amp; runs /stock, /market, /brief, /compare.
                  </p>
                </div>
                <Switch
                  label="Autonomous Agentic Search"
                  checked={agenticMode}
                  onCheckedChange={(on) => {
                    setAgenticMode(on);
                    if (on) setWebSearch(true);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold">
                    <TrendingUp className="size-3.5 text-ok" aria-hidden />
                    Live Market Data (NSE / BSE / MSE)
                  </p>
                  <p className="text-[11px] text-muted">
                    Real-time stock quotes, NIFTY/SENSEX, Gold, Forex &amp; Crypto.
                  </p>
                </div>
                <Switch
                  label="Live Market Data"
                  checked={marketData}
                  onCheckedChange={(on) => {
                    setMarketData(on);
                    if (on) setAgenticMode(true);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold">
                    <Globe className="size-3.5 text-sky" aria-hidden />
                    Always Search Open Web
                  </p>
                  <p className="text-[11px] text-muted">
                    {webSearch ? "Forces live web articles, images, videos & citations." : "Force open-web lookup on every prompt."}
                  </p>
                </div>
                <Switch label="Open Web Search" checked={webSearch} onCheckedChange={setWebSearch} />
              </div>
              {(webSearch || agenticMode) && searchProviders.length > 0 && (
                <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                  <label htmlFor="pg-search-provider" className="block text-[11px] font-semibold text-foreground/85">
                    Search provider
                  </label>
                  <Select
                    id="pg-search-provider"
                    value={searchProvider}
                    onChange={(e) => setSearchProvider(e.target.value as SearchProviderChoice)}
                    className="h-9 text-xs"
                  >
                    <option value="auto">Auto (Best configured provider)</option>
                    {searchProviders.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.name} {p.configured ? "• Ready" : `• Add ${p.envKeyName ?? "key"}`}
                      </option>
                    ))}
                  </Select>
                  {activeSearchProvider ? (
                    <p className="text-[11px] leading-snug text-muted">
                      {activeSearchProvider.configured
                        ? activeSearchProvider.description
                        : `Set ${activeSearchProvider.envKeyName} in .env to enable ${activeSearchProvider.name} (falls back to Open Web automatically until set).`}
                    </p>
                  ) : (
                    <p className="text-[11px] leading-snug text-muted">
                      Checks TinyFish, SearXNG, Firecrawl, Jina, Tavily, Brave in DB priority order, with built-in zero-key Open Web fallback.
                    </p>
                  )}
                </div>
              )}
            </div>

            {model.isThinking && (
              <div className="space-y-1.5 rounded-xl border border-border bg-surface-2/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-bold">
                      <BrainCircuit className="size-3.5 text-sky" aria-hidden />
                      Deep thinking
                    </p>
                    <p className="text-[11px] text-muted">
                      {thinking
                        ? "Focused reasoning + detailed answer. Skip anytime while thinking."
                        : "Off for instant sub-second replies."}
                    </p>
                  </div>
                  <Switch
                    label="Deep thinking"
                    checked={thinking}
                    onCheckedChange={handleThinkingToggle}
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="pg-system" className="text-sm font-semibold">System prompt</label>
                <div className="flex items-center gap-1.5">
                  {system.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => { setSystem(""); setActiveTemplateName(null); }}
                      className="text-[11px] font-semibold text-muted hover:text-foreground hover:underline"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTemplateModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-lavender/40 bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-lavender transition hover:border-lavender hover:bg-primary/25"
                  >
                    <LayoutTemplate className="size-3" aria-hidden />
                    Templates
                  </button>
                </div>
              </div>
              <Textarea
                id="pg-system"
                rows={3}
                maxLength={8000}
                value={system}
                onChange={(e) => { setSystem(e.target.value); setActiveTemplateName(null); }}
                placeholder="You are a helpful assistant."
              />
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick system prompt templates">
                {quickTemplates.map((tpl) => {
                  const isCurrent = activeTemplateName === tpl.name && system === tpl.prompt;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyPromptTemplate(tpl)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition",
                        isCurrent
                          ? "border-lavender bg-primary/20 text-foreground"
                          : "border-border bg-surface-2/60 text-muted hover:border-lavender/50 hover:text-foreground",
                      )}
                      title={tpl.tagline}
                    >
                      {tpl.name.replace("Senior Software ", "").replace("Direct-Response ", "").replace("Deep ", "")}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setTemplateModalOpen(true)}
                  className="rounded-full border border-dashed border-lavender/45 px-2 py-0.5 text-[10.5px] font-semibold text-lavender hover:bg-primary/10"
                >
                  All {PLAYGROUND_PROMPT_TEMPLATES.length}...
                </button>
              </div>
              <p className="text-[11px] text-muted">
                {activeTemplateName
                  ? `Active template: ${activeTemplateName}. Edit freely.`
                  : "Optional. Sets the model's role, constraints, and output format."}
              </p>
            </div>

            <Field label={`Temperature: ${temperature.toFixed(2)}`} htmlFor="pg-temp">
              <input id="pg-temp" type="range" min={0} max={1} step={0.05} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} className="w-full accent-[rgb(var(--rn-primary))]" />
            </Field>
            {collections.length > 0 && (
              <fieldset className="space-y-2 rounded-xl border border-border bg-surface-2/50 p-3">
                <legend className="flex items-center gap-1.5 text-sm font-semibold"><BookOpen className="size-4 text-lavender" aria-hidden />Knowledge base</legend>
                <p className="text-xs text-muted">Ground replies in these collections with inline citations &amp; sources.</p>
                <ul className="max-h-36 space-y-1.5 overflow-auto pr-1">
                  {collections.map((c) => (
                    <li key={c.id}><Checkbox checked={kb.includes(c.id)} onChange={() => setKb((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]))} label={<span>{c.name} <span className="text-xs text-muted">({c.documents})</span></span>} /></li>
                  ))}
                </ul>
              </fieldset>
            )}
            {canAttachImage && (
              <Field
                label="Attach image"
                htmlFor="pg-image"
                required={model.slug === "paligemma"}
                hint={model.slug === "paligemma" ? "Attach an image, then ask about it." : "Optional. Attach a screenshot, chart or photo to analyze."}
              >
                <input id="pg-image" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ""; }}
                  className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary/20 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-foreground" />
                {image && (
                  <span className="mt-2 flex items-center gap-3">
                    <img src={image} alt="Attached" className="size-16 rounded-lg border border-border object-cover" />
                    <Button variant="outline" size="sm" onClick={() => setImage(null)}>Remove</Button>
                  </span>
                )}
              </Field>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="pg-max" className="text-sm font-semibold">Max tokens</label>
                {thinking && model.isThinking && (
                  <Badge tone="info" className="rounded-full px-2 py-0 text-[10px]">
                    {autoTokenScaled ? "Auto-scaled" : "Deep Think budget"}
                  </Badge>
                )}
              </div>
              <Select
                id="pg-max"
                value={maxTokens}
                onChange={(e) => {
                  const next = e.target.value;
                  setMaxTokens(next);
                  setAutoTokenScaled(false);
                  if (!thinking) savedFastMaxTokensRef.current = next;
                }}
              >
                {tokenOptions.map((v) => (
                  <option key={v} value={String(v)}>
                    {v.toLocaleString("en-US")} tokens
                  </option>
                ))}
              </Select>
              {thinking && model.isThinking && (
                <p className="text-[11px] leading-snug text-muted">
                  Dynamically sized for both internal reasoning and a detailed final answer.
                </p>
              )}
            </div>
          </>
        )}
        {mode === "embedding" && (
          <Field label="Input type" htmlFor="pg-itype" hint="Use query for search text and passage for documents you index.">
            <Select id="pg-itype" value={inputType} onChange={(e) => setInputType(e.target.value as "query" | "passage")}><option value="query">query</option><option value="passage">passage</option></Select>
          </Field>
        )}
        {mode === "chat" && turns.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              abortRef.current?.abort();
              activeStreamRef.current = null;
              setBusy(false);
              setTurns([]);
              setActiveCite({});
              setOpenThinking({});
              setError(undefined);
            }}
          >
            <Eraser className="size-3.5" aria-hidden />Clear conversation
          </Button>
        )}
      </Card>

      <Card className="flex min-h-[540px] flex-col p-4">
        {mode === "chat" ? (
          <>
            {activeAgentTemplate && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-lavender/35 bg-primary/10 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Bot className="size-4 shrink-0 text-lavender" aria-hidden />
                    <span className="truncate text-xs font-extrabold text-foreground">
                      Testing Template: {activeAgentTemplate.name}
                    </span>
                    <Badge tone="primary" className="text-[10px]">{activeAgentTemplate.category}</Badge>
                    {marketData && <Badge tone="success" className="text-[10px]">NSE / BSE / MSE</Badge>}
                    {agenticMode && <Badge tone="info" className="text-[10px]">Auto Search</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted">{activeAgentTemplate.tagline}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" variant="outline" size="sm" onClick={() => setAgentTemplateModalOpen(true)}>
                    Switch
                  </Button>
                  <ButtonLink href={`/bots/new?type=ai&template=${activeAgentTemplate.id}`} size="sm">
                    Deploy to Telegram <ArrowRight className="size-3.5" aria-hidden />
                  </ButtonLink>
                  <button
                    type="button"
                    aria-label="Clear active agent template"
                    onClick={() => {
                      setActiveAgentTemplate(null);
                      setActiveTemplateName(null);
                      setSystem("");
                    }}
                    className="rounded-md p-1 text-muted hover:bg-foreground/10 hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="min-h-[360px] flex-1 space-y-3 overflow-y-auto pr-1" role="log" aria-live="polite" aria-label="Conversation">
              {turns.length === 0 && !busy && (
                <div className="grid h-full min-h-[320px] place-items-center text-center text-muted">
                  <div className="max-w-xl px-2">
                    <Sparkles className="mx-auto mb-2 size-8 text-lavender" aria-hidden />
                    <p className="text-sm font-semibold text-foreground/90">
                      {activeAgentTemplate
                        ? `Test ${activeAgentTemplate.name} live with ${model.name}`
                        : `Send a message to start chatting with ${model.name}.`}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {marketData
                        ? "Live NSE/BSE/MSE market quotes + open web research active. Ask for a single price, full analysis, comparison, or /brief."
                        : webSearch || agenticMode
                          ? "Autonomous Live Search active — replies include verified web sources, tables, images & videos."
                          : thinking && model.isThinking
                            ? `Deep Thinking active (${Number(maxTokens).toLocaleString("en-US")} max tokens) — focused reasoning with Skip option.`
                            : kb.length > 0
                              ? `Grounded in ${kb.length} selected knowledge ${kb.length === 1 ? "collection" : "collections"} with live citations.`
                              : "Responses stream token-by-token in real time. Or load an Agentic AI template below."}
                    </p>

                    {activeAgentTemplate?.starterPrompts && activeAgentTemplate.starterPrompts.length > 0 ? (
                      <div className="mt-4 space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Try a starter prompt</p>
                        <div className="flex flex-wrap justify-center gap-2">
                          {activeAgentTemplate.starterPrompts.map((sp) => (
                            <button
                              key={sp.label}
                              type="button"
                              onClick={() => void submitPromptText(sp.prompt)}
                              className="rounded-xl border border-lavender/40 bg-surface-2/80 px-3 py-1.5 text-left text-xs font-semibold text-foreground transition hover:border-lavender hover:bg-primary/15"
                            >
                              {sp.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Quick-test an Agentic AI Template</p>
                        <div className="flex flex-wrap justify-center gap-2">
                          {quickAgenticTemplates.slice(0, 4).map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => applyAgentTemplate(tpl)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-2/75 px-3 py-1.5 text-xs font-semibold text-foreground/90 transition hover:border-lavender/60 hover:bg-primary/10"
                            >
                              <Bot className="size-3.5 text-lavender" aria-hidden />
                              {tpl.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {turns.map((t) => {
                const activeIdx = activeCite[t.id] ?? null;
                const thinkOpen = Boolean(openThinking[t.id]);
                const userAvatarSrc = !avatarFailed
                  ? (user?.avatarUrl ?? (user?.demo ? "/images/illustrations/avatar.png" : null))
                  : null;
                const liveThinkSeconds = t.thinkingActive && activeStreamRef.current?.botTurnId === t.id
                  ? Math.max(0.1, (thinkingClock - activeStreamRef.current.startedAt) / 1000).toFixed(1)
                  : t.thinkingMs
                    ? (t.thinkingMs / 1000).toFixed(1)
                    : null;
                const showThinkingBar = t.role === "assistant" && (t.thinkingActive || t.skippedThinking || Boolean(t.thinking));
                const canSkip = t.role === "assistant" && Boolean(t.streaming && t.thinkingActive && !t.content);

                return (
                  <div key={t.id} className={cn("flex gap-2.5", t.role === "user" && "flex-row-reverse")}>
                    {t.role === "user" ? (
                      userAvatarSrc ? (
                        <img
                          src={userAvatarSrc}
                          alt={user?.name ? `${user.name} profile picture` : "Your profile picture"}
                          title={user?.name}
                          width={32}
                          height={32}
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="size-8 shrink-0 rounded-full object-cover ring-2 ring-primary/60"
                        />
                      ) : user ? (
                        <span
                          title={user.name}
                          aria-label={user.name}
                          className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-secondary text-xs font-bold text-white ring-2 ring-primary/40"
                        >
                          {user.initials || initialsOf(user.name)}
                        </span>
                      ) : (
                        <span className="btn-primary-bg grid size-8 shrink-0 place-items-center rounded-full text-white" aria-hidden>
                          <User className="size-4" />
                        </span>
                      )
                    ) : (
                      <ProviderMark
                        providerKey={t.providerKey ?? model.providerKey}
                        name={t.providerName ?? model.providerName}
                        size="avatar"
                      />
                    )}
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm",
                        t.role === "user"
                          ? "btn-primary-bg rounded-tr-sm text-white"
                          : "rounded-tl-sm bg-surface-2 ring-1 ring-border",
                      )}
                    >
                      {t.image && <img src={t.image} alt="Attached image" className="mb-2 max-h-52 rounded-lg border border-white/15 object-contain" />}

                      {t.role === "user" ? (
                        <div className="flex items-start gap-2">
                          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{t.content}</p>
                          <CopyBubbleButton text={t.content} tone="user" label="Copy query" />
                        </div>
                      ) : (
                        <>
                          {t.content && (
                            <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                              <span className="truncate text-[11px] font-semibold text-muted">
                                {t.modelName ?? model.name}
                              </span>
                              <CopyBubbleButton text={t.content} tone="assistant" label="Copy response" showLabel />
                            </div>
                          )}

                          {(t.agentic || (t.agenticSteps && t.agenticSteps.length > 0)) && (
                            <AgenticActivityPanel
                              steps={t.agentic?.steps ?? t.agenticSteps}
                              quotes={t.agentic?.marketQuotes}
                              variant="playground"
                            />
                          )}

                          {showThinkingBar && (
                            <div className="rn-think-box mb-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  disabled={!t.thinking}
                                  onClick={() => setOpenThinking((prev) => ({ ...prev, [t.id]: !prev[t.id] }))}
                                  className="inline-flex min-w-0 items-center gap-1.5 text-left text-xs font-semibold text-foreground/90 disabled:cursor-default"
                                  aria-expanded={t.thinking ? thinkOpen : undefined}
                                >
                                  {t.thinkingActive ? (
                                    <BrainCircuit className="size-3.5 shrink-0 animate-pulse text-sky" aria-hidden />
                                  ) : (
                                    <BrainCircuit className="size-3.5 shrink-0 text-lavender" aria-hidden />
                                  )}
                                  <span className="truncate">
                                    {t.thinkingActive
                                      ? `Deep thinking...${liveThinkSeconds ? ` ${liveThinkSeconds}s` : ""}`
                                      : t.skippedThinking
                                        ? `Skipped thinking${liveThinkSeconds ? ` after ${liveThinkSeconds}s` : ""} · answering directly`
                                        : `Thought for ${liveThinkSeconds ?? "0.5"}s`}
                                  </span>
                                  {t.thinking && (
                                    thinkOpen
                                      ? <ChevronDown className="size-3.5 shrink-0 text-muted" aria-hidden />
                                      : <ChevronRight className="size-3.5 shrink-0 text-muted" aria-hidden />
                                  )}
                                </button>
                                {canSkip && (
                                  <button
                                    type="button"
                                    onClick={() => void skipThinking(t.id)}
                                    className="rn-skip-think-btn"
                                  >
                                    <FastForward className="size-3 shrink-0" aria-hidden />
                                    Skip thinking
                                  </button>
                                )}
                              </div>
                              {t.thinking && thinkOpen && (
                                <pre className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-surface/75 p-2.5 font-mono text-[11px] leading-relaxed text-muted">
                                  {t.thinking}
                                </pre>
                              )}
                            </div>
                          )}

                          {t.streaming && !t.content ? (
                            !t.thinkingActive && (
                              <span className="inline-flex items-center gap-2 text-xs text-muted">
                                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                                {t.skippedThinking
                                  ? "Generating direct answer..."
                                  : marketData
                                    ? "Fetching live NSE/BSE/MSE quotes & web sources..."
                                    : webSearch || agenticMode
                                      ? "Running autonomous web search & synthesizing..."
                                      : kb.length > 0
                                        ? "Searching knowledge & generating..."
                                        : `${model.name} is replying...`}
                              </span>
                            )
                          ) : (
                            <CitedText
                              text={t.content}
                              sources={t.sources}
                              activeIndex={activeIdx}
                              onSelect={(idx) => setActiveCite((prev) => ({ ...prev, [t.id]: prev[t.id] === idx ? null : idx }))}
                              variant="playground"
                              streaming={t.streaming}
                            />
                          )}

                          {!t.streaming && t.content && (
                            <MessageLinkPreviews text={t.content} sources={t.sources} webMedia={t.webMedia} variant="playground" />
                          )}
                          {t.webMedia && (t.webMedia.images.length > 0 || t.webMedia.videos.length > 0) && (
                            <WebMediaPanel media={t.webMedia} variant="playground" />
                          )}
                          {t.sources && t.sources.length > 0 && (
                            <SourcesPanel
                              text={t.content}
                              sources={t.sources}
                              retrieval={t.retrieval}
                              activeIndex={activeIdx}
                              onSelect={(idx) => setActiveCite((prev) => ({ ...prev, [t.id]: idx }))}
                              variant="playground"
                            />
                          )}
                          {!t.streaming && (t.meta || t.content) && (
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-1.5">
                              <p className="text-[11px] text-muted">{t.meta ?? ""}</p>
                              {t.content && <CopyBubbleButton text={t.content} tone="assistant" label="Copy response" showLabel />}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-sm text-bad">{error}</p>}
            {image && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2/70 px-2.5 py-1.5 text-xs">
                <ImagePlus className="size-4 text-lavender" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-foreground/85">Image ready — auto-fill a prompt from this photo or type your own</span>
                <button
                  type="button"
                  disabled={autoFilling || busy}
                  onClick={() => void runAutoFillCommand(getCommandAutoFill("describe", "describe"), "chat")}
                  className="inline-flex items-center gap-1 rounded-md border border-lavender/50 bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-lavender hover:bg-primary/25 disabled:opacity-50"
                >
                  {autoFilling ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Sparkles className="size-3" aria-hidden />}/describe
                </button>
                <button
                  type="button"
                  disabled={autoFilling || busy}
                  onClick={() => void runAutoFillCommand(getCommandAutoFill("ocr", "describe"), "chat")}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] font-semibold text-foreground/85 hover:border-lavender/50 disabled:opacity-50"
                >
                  /ocr
                </button>
                <button type="button" className="font-semibold text-bad hover:underline" onClick={() => setImage(null)}>Remove</button>
              </div>
            )}
            {visibleChatSlash.length > 0 && (
              <div className="mt-2 rounded-xl border border-lavender/35 bg-surface/95 p-1.5 shadow-lg">
                <div className="flex items-center justify-between px-2 py-1">
                  <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted">
                    {image ? "✨ Select command — Vision LLM will read your image & auto-fill" : "✨ Slash commands — click to auto-fill prompt"}
                  </p>
                  <button type="button" onClick={() => setSlashMenuOpen(false)} className="text-muted hover:text-foreground" aria-label="Close commands">
                    <X className="size-3.5" aria-hidden />
                  </button>
                </div>
                <ul className="grid max-h-48 gap-0.5 overflow-y-auto sm:grid-cols-2">
                  {visibleChatSlash.map((spec) => (
                    <li key={spec.command}>
                      <button
                        type="button"
                        disabled={autoFilling}
                        onClick={() => void runAutoFillCommand(spec, "chat")}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-primary/15"
                      >
                        <span className="font-bold text-lavender">/{spec.command}</span>
                        <span className="min-w-0 flex-1 truncate text-muted">{spec.label}</span>
                        <Sparkles className="size-3 shrink-0 text-lavender/75" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {activeAgentTemplate?.starterPrompts && activeAgentTemplate.starterPrompts.length > 0 && turns.length > 0 && !busy && (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Quick test prompts">
                {activeAgentTemplate.starterPrompts.map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => void submitPromptText(sp.prompt)}
                    className="rounded-full border border-border bg-surface-2/70 px-2.5 py-0.5 text-[11px] font-semibold text-muted transition hover:border-lavender/60 hover:text-foreground"
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={sendChat} className="mt-3 flex items-end gap-2">
              <Button
                type="button"
                variant={slashMenuOpen ? "subtle" : "outline"}
                onClick={() => setSlashMenuOpen((v) => !v)}
                disabled={busy || autoFilling}
                title="Slash commands with prompt auto-fill (or type /)"
                aria-label="Slash commands auto-fill"
                className="size-11 shrink-0 px-0"
              >
                {autoFilling ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Slash className="size-4" aria-hidden />}
              </Button>
              <Textarea
                aria-label="Message"
                rows={2}
                maxLength={8000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  autoFilling
                    ? "Reading image and auto-filling prompt..."
                    : marketData
                      ? "Type / for auto-fill, or ask for NSE/BSE/MSE prices, /stock TCS, /market, /brief..."
                      : webSearch || agenticMode
                        ? "Type / for auto-fill (/describe, /ocr, /search, /brief...) or ask naturally..."
                        : kb.length > 0
                          ? "Type / for auto-fill or ask about your knowledge base..."
                          : "Type / for command auto-fill (/describe, /ocr, /code...) or type a message..."
                }
                className="min-h-[52px] flex-1"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
              />
              <Button type="submit" disabled={busy || autoFilling || !draft.trim()} aria-label="Send message" className="size-11 px-0"><ArrowUp className="size-5" aria-hidden /></Button>
            </form>
          </>
        ) : (
          <form onSubmit={runOnce} className="flex flex-1 flex-col gap-4">
            {mode === "image" ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Aspect Ratio" htmlFor="pg-aspect">
                    <Select id="pg-aspect" value={imageAspect} onChange={(e) => setImageAspect(e.target.value as DesignAspect)}>
                      {DESIGN_ASPECTS.map((a) => (
                        <option key={a} value={a}>
                          {a === "16:9" ? "16:9 · YouTube Thumbnail / Banner" : a === "9:16" ? "9:16 · Reels / Shorts / Story" : a === "1:1" ? "1:1 · Square / Logo / Post" : a === "3:4" ? "3:4 · Poster / Flyer" : "4:3 · Classic"}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Style Preset (optional)" htmlFor="pg-style">
                    <Select id="pg-style" value={imageStyle} onChange={(e) => setImageStyle(e.target.value)}>
                      <option value="">Auto / Custom prompt</option>
                      {DESIGN_STYLES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </Select>
                  </Field>
                </div>

                {canRefImage && (
                  <div className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold">Reference Photos (up to 4) {remixMode && <Badge tone="info" className="ml-1 rounded-full text-[10px]">Remix mode</Badge>}</p>
                        <p className="text-[11px] text-muted">Upload your portrait, channel logo, or game art — just like ChatGPT thumbnail editing.</p>
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          ref={refInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          multiple
                          className="hidden"
                          onChange={(e) => { void pickRefImages(e.target.files); e.target.value = ""; }}
                        />
                        <Button type="button" variant="outline" size="sm" disabled={refImages.length >= 4} onClick={() => refInputRef.current?.click()}>
                          <ImagePlus className="size-3.5" aria-hidden />Add photo ({refImages.length}/4)
                        </Button>
                        {refImages.length > 0 && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => { setRefImages([]); setRemixMode(false); }}>Clear</Button>
                        )}
                      </div>
                    </div>
                    {refImages.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {refImages.map((src, idx) => (
                          <div key={idx} className="group relative size-16 overflow-hidden rounded-lg border border-border bg-background">
                            <img src={src} alt={`Reference ${idx + 1}`} className="size-full object-cover" />
                            <button
                              type="button"
                              aria-label={`Remove reference ${idx + 1}`}
                              onClick={() => setRefImages((prev) => prev.filter((_, j) => j !== idx))}
                              className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded bg-black/75 text-white opacity-90 hover:bg-danger"
                            >
                              <X className="size-3" aria-hidden />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-muted">Auto-fill command:</span>
                      {(["thumbnail", "remix", "banner", "poster", "reel", "product", "logo", "imagine"] as const).map((cmdName) => (
                        <button
                          key={cmdName}
                          type="button"
                          disabled={autoFilling || busy}
                          onClick={() => void runAutoFillCommand(getCommandAutoFill(cmdName, "image"), "image")}
                          className="rounded-full border border-border bg-surface-2/80 px-2 py-0.5 text-[11px] font-semibold text-foreground/85 transition hover:border-lavender/60 hover:bg-primary/15 hover:text-lavender disabled:opacity-50"
                        >
                          /{cmdName}
                        </button>
                      ))}
                    </div>
                    {refImages.length > 0 && (
                      <Button
                        type="button"
                        variant="subtle"
                        size="sm"
                        disabled={autoFilling || busy}
                        onClick={() => void runAutoFillCommand(getCommandAutoFill(remixMode ? "remix" : "thumbnail", "image"), "image")}
                      >
                        {autoFilling ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
                        {autoFilling ? "Reading photo..." : "Auto-fill from photo"}
                      </Button>
                    )}
                  </div>
                  <Field label={remixMode ? "What would you like to change?" : "Prompt"} htmlFor="pg-prompt" required error={fe.prompt}>
                    <Textarea
                      id="pg-prompt"
                      rows={4}
                      maxLength={2000}
                      value={prompt}
                      onChange={(e) => { setPrompt(e.target.value); setFe((s) => ({ ...s, prompt: undefined })); }}
                      placeholder={
                        autoFilling
                          ? "Vision LLM is reading your photo to auto-fill the prompt..."
                          : remixMode
                            ? "e.g. Use my second photo instead, make the LIVE badge red, and enlarge the title"
                            : canRefImage
                              ? "e.g. I want an Assassin's Creed Shadows live stream YouTube thumbnail with a red LIVE badge"
                              : "A futuristic neon city reflected in calm rain puddles at night, photorealistic"
                      }
                    />
                  </Field>
                </div>
              </div>
            ) : (
              <Field label={mode === "embedding" ? "Text to embed" : "Text to evaluate"} htmlFor="pg-text" required error={fe.text}><Textarea id="pg-text" rows={5} maxLength={8000} value={text} onChange={(e) => { setText(e.target.value); setFe((s) => ({ ...s, text: undefined })); }} placeholder={mode === "embedding" ? "How do I connect a Telegram bot?" : "The package arrived with a broken screen."} /></Field>
            )}
            {mode === "decision" && <Field label="Yes/no question" htmlFor="pg-question" required error={fe.question}><Input id="pg-question" maxLength={500} value={question} onChange={(e) => { setQuestion(e.target.value); setFe((s) => ({ ...s, question: undefined })); }} placeholder="Does the customer report a damaged item?" /></Field>}
            <div><Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}{busy ? "Running..." : "Run"}</Button></div>
            {error && <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-sm text-bad">{error}</p>}
            {result?.kind === "embedding" && (
              <div className="space-y-2 rounded-xl border border-border bg-surface-2/70 p-4 text-sm">
                <p><span className="font-semibold">{result.dimensions.toLocaleString("en-US")}</span> dimensions &bull; norm {result.norm.toFixed(3)} &bull; {(result.ms / 1000).toFixed(1)}s</p>
                <p className="break-all font-mono text-xs text-muted">[{result.preview.map((v) => v.toFixed(4)).join(", ")}, ...]</p>
              </div>
            )}
            {result?.kind === "image" && (
              <div className="space-y-2">
                <ImageResult
                  base64={result.imageBase64}
                  prompt={prompt}
                  revisedPrompt={result.revisedPrompt}
                  name={result.modelUsed || model.name}
                  seconds={result.ms / 1000}
                />
                {canRefImage && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs">
                    <span className="text-foreground/85">Want to tweak this result or swap your photo (like ChatGPT)?</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const mime = result.imageBase64.startsWith("iVBOR") ? "image/png" : result.imageBase64.startsWith("UklGR") ? "image/webp" : "image/jpeg";
                        setRefImages([`data:${mime};base64,${result.imageBase64}`]);
                        setRemixMode(true);
                        setPrompt("");
                      }}
                    >
                      <Sparkles className="size-3.5" aria-hidden />Remix this image
                    </Button>
                  </div>
                )}
              </div>
            )}
            {result?.kind === "decision" && (
              <div className="space-y-2 rounded-xl border border-border bg-surface-2/70 p-4">
                <p className="text-sm">Probability of &ldquo;yes&rdquo;: <span className="text-lg font-extrabold">{(result.probability * 100).toFixed(1)}%</span></p>
                <div className="h-2.5 overflow-hidden rounded-full bg-foreground/10" role="img" aria-label={`${(result.probability * 100).toFixed(0)} percent`}><div className="h-full rounded-full bg-gradient-to-r from-info to-primary" style={{ width: `${result.probability * 100}%` }} /></div>
              </div>
            )}
          </form>
        )}
      </Card>

      <PromptTemplateModal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        scope="playground"
        activePrompt={system}
        onApply={applyPromptTemplate}
      />

      <AgenticTemplateModal
        open={agentTemplateModalOpen}
        onClose={() => setAgentTemplateModalOpen(false)}
        activeTemplateId={activeAgentTemplate?.id ?? null}
        onApply={applyAgentTemplate}
      />
    </div>
  );
}
