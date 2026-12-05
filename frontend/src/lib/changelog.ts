import { MODEL_CATALOG, PROVIDER_CATALOG } from "@backend/server/ai/model-catalog";
import { AGENT_TEMPLATES, AGENTIC_TEMPLATES } from "@/lib/agent-templates";
import { APP_VERSION } from "@/lib/app-version";

export type ChangelogCategory =
  | "AI Models"
  | "Telegram & Agents"
  | "Creative Studio"
  | "Analytics & Limits"
  | "Notifications & UX"
  | "Security & Infra";

export type ChangeKind = "New" | "Improved" | "Fixed";

export interface ChangelogItem {
  id: string;
  title: string;
  summary: string;
  category: ChangelogCategory;
  kind: ChangeKind;
  route?: string;
  routeLabel?: string;
  highlights?: string[];
  featured?: boolean;
}

export interface ChangelogRelease {
  version: string;
  tag: string;
  title: string;
  releasedAt: string;
  isLatest: boolean;
  summary: string;
  items: ChangelogItem[];
}

export const CHANGELOG_CATEGORIES: ChangelogCategory[] = [
  "AI Models",
  "Telegram & Agents",
  "Creative Studio",
  "Analytics & Limits",
  "Notifications & UX",
  "Security & Infra",
];

export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: APP_VERSION,
    tag: `v${APP_VERSION}`,
    title: "Next-Gen OpenAI & Gemini OCR Models, Paid Spend Guardrails, Command Auto-Fill & Mobile PWA",
    releasedAt: "December 2026",
    isLatest: true,
    summary:
      "A major AI & UX milestone bringing the latest active OpenAI GPT-6/5.6 and Google Gemini 4/3.8 text, multimodal, and OCR models with live API key health checks, hard monthly INR/USD spend limits, Telegram image-to-prompt auto-fill, reference-photo thumbnails, Windows & mobile browser notifications, and full iOS Safari touch & video fullscreen compatibility.",
    items: [
      {
        id: "latest-openai-gemini-ocr",
        title: "OpenAI GPT-6/5.6 & Google Gemini 4/3.8 Text, Multimodal & OCR Models",
        summary:
          "Retired deprecated GPT-4o/4.1 and Gemini 2.5 models in favor of active flagship and fast tiers (GPT-6.2 Astra/Sol, GPT-6.1 Terra, GPT-6 Luna, GPT-5.6 Sol/Luna, Gemini 4 Carbon/Neon/Hydrogen, Gemini 3.8/3.6 Flash) plus dedicated OCR document & receipt vision pipelines.",
        category: "AI Models",
        kind: "New",
        route: "/ai/models",
        routeLabel: "Explore Model Catalog",
        highlights: [
          "Official OpenAI Blossom brand identity and live provider filters",
          "Built-in OCR extraction for receipts, tables, screenshots, and PDFs",
          "BYOK paid provider integration across Bots, AI Agents, and Playground",
        ],
        featured: true,
      },
      {
        id: "live-api-key-validation",
        title: "Live Paid API Key Verification & Visual Status Badges",
        summary:
          "Verify OpenAI and Google Gemini API keys in real time with persisted Active, Invalid, Quota Exceeded, or Error visual badges across Model Catalog, Playground, and AI Agent Wizards.",
        category: "AI Models",
        kind: "New",
        route: "/ai/models",
        routeLabel: "Manage Provider Keys",
        highlights: [
          "Instant Verify Key check without exposing saved secrets",
          "Encrypted AES-256-GCM storage with one-click re-verify and remove",
        ],
        featured: true,
      },
      {
        id: "telegram-command-autofill",
        title: "Telegram Command Auto-Fill & Image-to-Prompt Generation",
        summary:
          "Selecting any slash command like /describe, /ocr, /thumbnail, /remix, /stock, or /search now offers instant quick-fill templates — and uploading a photo with a command automatically inspects the image and generates a tailored prompt.",
        category: "Telegram & Agents",
        kind: "New",
        route: "/ai/playground",
        routeLabel: "Try in Playground",
        highlights: [
          "Inline Telegram quick-fill buttons for zero-friction mobile replies",
          "Vision auto-prompting for /describe, /ocr, /thumbnail, and custom commands",
          "Available in Telegram, Model Playground, Preview, and AI Agent Wizard",
        ],
        featured: true,
      },
      {
        id: "reference-photo-thumbnails",
        title: "Reference-Photo YouTube Thumbnails, /remix & Creative Studios",
        summary:
          "Upload a face, product, or brand photo once (or attach per chat) to generate ChatGPT-style YouTube thumbnails, posters, logos, and banners with GPT-Image-2.6 and Gemini Nano Banana 2.1.",
        category: "Creative Studio",
        kind: "New",
        route: "/bots/new?mode=ai",
        routeLabel: "Launch AI Agent Wizard",
        highlights: [
          "4 Creative Studio templates + /remix iterative design editing",
          "Default reference photo upload and AI Auto-Fill inside the Bot Wizard",
        ],
        featured: true,
      },
      {
        id: "analytics-inr-usd-spend-limits",
        title: "INR (₹) & USD ($) Token Analytics + Hard Paid Model Spend Limits",
        summary:
          "Track exact input/output tokens and charges side by side in Indian Rupees (₹) and US Dollars ($). Set monthly caps per paid model or globally — once reached, the model hard-stops with instant Email, In-App, Browser, and Telegram limit alerts.",
        category: "Analytics & Limits",
        kind: "New",
        route: "/analytics",
        routeLabel: "View Analytics & Limits",
        highlights: [
          "Live currency switcher (INR ₹ / USD $) with real-time token metering",
          "Hard 402 guardrail prevents unexpected API charges on Telegram & Playground",
          "Simultaneous Brevo Email, In-App Bell, Browser Push, and Telegram notice",
        ],
        featured: true,
      },
      {
        id: "agentic-closing-analysis",
        title: "Agentic AI Closing Analysis & NSE/BSE/MSE Market Research",
        summary:
          "Every Agentic AI research, market, news, and crypto workflow now appends a structured closing 📊 Analysis summary with key takeaways, live Indian/global ticker context, and citations.",
        category: "Telegram & Agents",
        kind: "Improved",
        route: "/templates",
        routeLabel: "Browse AI Templates",
        highlights: [
          "Guaranteed 📊 Analysis closing section on all Agentic templates",
          "Live Indian stock market (NSE, BSE, MSE) and global web search grounding",
        ],
        featured: true,
      },
      {
        id: "browser-mobile-notifications",
        title: "Windows, All Android (Android 13–16+) & iOS PWA Browser Push Notifications",
        summary:
          "Enable native OS-level alerts across Windows Action Center, macOS, all Android devices & browsers (Android 13, 14, 15, 16+ Chrome, Edge, Samsung Internet, Firefox & installed WebAPKs), and iOS Home Screen web apps.",
        category: "Notifications & UX",
        kind: "New",
        route: "/settings/notifications",
        routeLabel: "Notification Settings",
        highlights: [
          "Pre-warmed active Service Worker for instant Android 13–16+ notifications & vibration",
          "Android Client Hints OS detection + in-app WebView & POST_NOTIFICATIONS guidance",
          "1-click Enable + Send Test Alert in Settings and Notification Bell",
        ],
        featured: false,
      },
      {
        id: "ios-mobile-touch-fullscreen",
        title: "iOS Safari & Mobile Responsive Overhaul + Video Fullscreen Fix",
        summary:
          "Rebuilt viewport fitting, safe-area insets, 16px touch input sizing (no Safari auto-zoom), tactile spring press animations, mobile quick-jump documentation nav, and native webkitEnterFullscreen video playback on iPhone & iPad.",
        category: "Notifications & UX",
        kind: "Fixed",
        route: "/docs",
        routeLabel: "Open Updated Docs",
        highlights: [
          "Zero horizontal overflow across 375px–430px iOS viewports",
          "Native iOS Safari video fullscreen + CSS viewport fallback everywhere",
          "Responsive Auth screens that stay scrollable with the iOS keyboard open",
        ],
        featured: false,
      },
      {
        id: "kb-watchdog-and-sso",
        title: "Knowledge Base Scraping Watchdog & Google SSO Sign-In",
        summary:
          "Eliminated stuck URL scraping jobs with per-page timeout watchdogs, recovery diagnostics, and cleaner chunking — alongside seamless one-click Google Single Sign-On across Login and Sign Up.",
        category: "Security & Infra",
        kind: "Fixed",
        route: "/knowledge-base",
        routeLabel: "Open Knowledge Base",
        highlights: [
          "Automatic stall recovery on slow or blocked external web pages",
          "One-click Google SSO with full-screen workspace greeting transition",
        ],
        featured: false,
      },
      {
        id: "cicd-auto-github-release",
        title: "Automated CI/CD GitHub Tagging & Detailed Release Notes Sync",
        summary:
          "Bumping package.json on main automatically verifies compliance/tests, creates an annotated vX.Y.Z Git tag, and publishes a GitHub Release synced with Added/Changed/Fixed/Removed changelogs, app features, and live codebase diffs.",
        category: "Security & Infra",
        kind: "New",
        route: "/changelog",
        routeLabel: "View Release History",
        highlights: [
          "Zero-duplicate SemVer detection via .github/workflows/release.yml",
          "Auto-generated routes, API endpoints, Supabase migrations, and commit summary",
          "Local preview anytime via pnpm release:notes + manual workflow_dispatch refresh",
        ],
        featured: false,
      },
    ],
  },
  {
    version: "0.1.0",
    tag: "v0.1.0",
    title: "Live API Keys, In-App Swagger UI, Signed Webhooks & Two-Way Telegram Sync",
    releasedAt: "November 2026",
    isLatest: false,
    summary:
      "Introduced production workspace API keys, interactive Swagger UI, Slack/Discord & signed HTTPS webhook triggers, real-time notification bell, two-way Telegram bot sync, and GIGW/WCAG 2.1 AA accessibility compliance.",
    items: [
      {
        id: "v010-api-swagger",
        title: "Scoped Workspace API Keys & Interactive Swagger UI",
        summary:
          "Generate SHA-256 hashed production API keys with granular permissions and test every workspace endpoint live inside RelayNest.",
        category: "Security & Infra",
        kind: "New",
        route: "/settings/api-keys",
        routeLabel: "API & Swagger",
      },
      {
        id: "v010-two-way-sync",
        title: "Two-Way Telegram Sync & Bot Lifecycle Audit History",
        summary:
          "Automatic detection of bots edited or revoked directly in BotFather, paired with a unified Bot History audit trail.",
        category: "Telegram & Agents",
        kind: "New",
        route: "/bots",
        routeLabel: "My Bots",
      },
      {
        id: "v010-webhooks-integrations",
        title: "Slack, Discord & Signed Incoming HTTPS Webhooks",
        summary:
          "Route Telegram alerts to Slack or Discord channels and kick off visual workflows from HMAC-signed webhooks.",
        category: "Telegram & Agents",
        kind: "New",
        route: "/integrations",
        routeLabel: "Integrations",
      },
      {
        id: "v010-compliance",
        title: "GIGW, WCAG 2.1 AA & VA/CA Security Hardening",
        summary:
          "Full keyboard navigation, screen-reader landmarks, high-contrast mode, reduced-motion toggles, SSRF guards, and AES-256-GCM encryption.",
        category: "Security & Infra",
        kind: "Improved",
        route: "/compliance",
        routeLabel: "Compliance Overview",
      },
    ],
  },
  {
    version: "0.0.9",
    tag: "v0.0.9",
    title: "Foundational Release — Visual Workflows, Knowledge Base RAG & AI Playground",
    releasedAt: "November 2026",
    isLatest: false,
    summary:
      "Launched the core RelayNest no-code Telegram bot builder, drag-and-drop visual workflow studio, Knowledge Base RAG ingestion (PDF/TXT/MD/URLs), Model Catalog, and Billing workspace.",
    items: [
      {
        id: "v009-builder-workflows",
        title: "No-Code Telegram Bot Builder & Visual Workflow Canvas",
        summary:
          "Connect Telegram bots in minutes with drag-and-drop triggers, conditions, API calls, delays, and message actions.",
        category: "Telegram & Agents",
        kind: "New",
        route: "/workflows",
        routeLabel: "Workflow Studio",
      },
      {
        id: "v009-rag-kb",
        title: "Knowledge Base (RAG) with Vector + Full-Text Retrieval",
        summary:
          "Upload PDFs, Markdown, text files, or web pages so AI agents answer grounded in your company documentation.",
        category: "AI Models",
        kind: "New",
        route: "/knowledge-base",
        routeLabel: "Knowledge Base",
      },
    ],
  },
];

export interface DynamicWhatsNewSnapshot {
  latestVersion: string;
  latestTag: string;
  latestReleasedAt: string;
  latestTitle: string;
  stats: {
    activeModels: number;
    paidModels: number;
    ocrAndVisionModels: number;
    providerCount: number;
    agentTemplates: number;
    agenticTemplates: number;
    newestModelNames: string[];
  };
  highlights: ChangelogItem[];
}

/**
 * Dynamically computes the live "What's New" feed by merging the latest changelog release
 * with real-time counts and newly added models/templates from MODEL_CATALOG & AGENT_TEMPLATES.
 * Any newly added model, provider, template, or changelog entry auto-updates the landing page.
 */
export function getDynamicWhatsNew(limit = 6): DynamicWhatsNewSnapshot {
  const activeModels = MODEL_CATALOG.filter((m) => m.isActive !== false);
  const paidModels = activeModels.filter((m) => !m.isFree);
  const ocrAndVisionModels = activeModels.filter(
    (m) =>
      m.modelType === "multimodal" ||
      m.inputModalities.includes("image") ||
      m.capabilities.some((c) => /ocr|vision/i.test(c)),
  );
  const newestModelNames = [...activeModels]
    .sort((a, b) => (b.releasedAt ?? "").localeCompare(a.releasedAt ?? "") || a.sortOrder - b.sortOrder)
    .slice(0, 6)
    .map((m) => m.name);

  const latest = CHANGELOG_RELEASES[0]!;
  const featured = latest.items.filter((i) => i.featured);
  const rest = latest.items.filter((i) => !i.featured);
  const highlights = [...featured, ...rest].slice(0, limit);

  return {
    latestVersion: latest.version,
    latestTag: latest.tag,
    latestReleasedAt: latest.releasedAt,
    latestTitle: latest.title,
    stats: {
      activeModels: activeModels.length,
      paidModels: paidModels.length,
      ocrAndVisionModels: ocrAndVisionModels.length,
      providerCount: PROVIDER_CATALOG.filter((p) => p.isActive).length,
      agentTemplates: AGENT_TEMPLATES.length,
      agenticTemplates: AGENTIC_TEMPLATES.length,
      newestModelNames,
    },
    highlights,
  };
}
