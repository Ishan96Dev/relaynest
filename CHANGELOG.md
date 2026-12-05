# Changelog

All notable changes are documented here. Format: [Keep a Changelog](https://keepachangelog.com/), versioning: [SemVer](https://semver.org/).

## [0.2.0] - 2026-12-05
### Added
- **Active OpenAI & Google Gemini Text, Multimodal, OCR & Image Models**: Added GPT-6.2 Astra/Sol, GPT-6.1 Terra, GPT-6 Luna, GPT-5.6 Sol/Luna, GPT-Image-2.6 Sunburst/Flare, Gemini 4 Carbon/Neon/Hydrogen, Gemini 3.8/3.6 Flash, and Gemini Nano Banana 2.1, retiring legacy GPT-4o/4.1 and Gemini 2.5 slugs. Official OpenAI Blossom SVG mark added.
- **Live Paid API Key Verification**: Real-time verification for BYOK OpenAI and Google Gemini keys persisted in `ai_provider_keys` with Active / Invalid / Quota Exceeded / Error badges across Model Catalog, Playground, and AI Agent Wizards.
- **Telegram Command Auto-Fill & Image-to-Prompt Generation**: Instant quick-fill buttons for `/describe`, `/ocr`, `/thumbnail`, `/remix`, `/stock`, `/search`, `/translate`, `/code`, and custom commands, plus automatic image inspection and prompt generation when uploading photos across Telegram, Playground, Preview, and Wizard.
- **Reference-Photo Thumbnails & Creative Studios**: ChatGPT-style YouTube thumbnail, poster, logo, and banner generation using uploaded reference photos, `/remix` iterative edits, 4 creative studio templates, and AI Wizard auto-fill.
- **INR (₹) & USD ($) Analytics + Hard Paid Spend Limits**: Dual-currency token & cost metering with hard-enforced monthly spend caps (`402 PAID_SPEND_LIMIT_REACHED`), sending simultaneous Brevo Email, In-App Bell, Browser Push, and Telegram alerts naming the exact model.
- **Windows, All Android (Android 13–16+) & iOS PWA Browser Push Notifications**: Pre-warmed active Service Worker (`public/sw.js`) and maskable PWA manifest (`site.webmanifest`) delivering native system notifications, haptics, and action clicks across Windows Action Center, macOS, all Android browsers (Android 13–16+ Chrome, Edge, Samsung Internet, Firefox & installed WebAPKs with Client Hints OS detection and in-app WebView guidance), and iOS Home Screen PWAs.
- **Automated CI/CD GitHub Tagging & Release Notes Sync**: Added `.github/workflows/release.yml` and `scripts/generate-release-notes.mjs` (`pnpm release:notes`) so bumping `package.json` on `main` runs compliance/typecheck/tests, pushes an annotated `vX.Y.Z` Git tag, and publishes a synced GitHub Release with detailed Added/Changed/Fixed/Removed changelogs, app features, routes, API endpoints, Supabase migrations, and commit diffs.
- **Changelog Page (`/changelog`) & Dynamic "What's New" Landing Section**: Searchable, filterable changelog navigable from the landing header and a live auto-synced What's New showcase on the landing page.

### Changed
- **Agentic AI Closing Analysis**: Every Agentic AI template now appends a structured closing `📊 Analysis` section with key takeaways and NSE/BSE/MSE/global research citations.
- **iOS Safari & Mobile Responsive Overhaul**: Added `viewportFit: "cover"`, `100dvh` layouts, 16px touch input sizing (no Safari auto-zoom), tactile spring touch animations, scrollable mobile auth screens, mobile quick-jump Docs strip, and native `webkitEnterFullscreen()` video fullscreen support.

### Fixed
- **Knowledge Base URL Scraping Watchdog**: Eliminated stalled scraping runs with per-page timeout watchdogs and stall recovery diagnostics.
- **Video Fullscreen on iOS Safari & Mobile**: Replaced container-only `requestFullscreen()` with smart iOS `webkitEnterFullscreen()` + CSS viewport fallback.

### Removed
- **Deprecated Legacy AI Models**: Retired legacy OpenAI (`gpt-4o`, `gpt-4.1`, `o4-mini`, `gpt-image-1`) and Google Gemini (`gemini-2.5-*`) catalog entries in favor of active GPT-6/5.6, GPT-Image-2.6, Gemini 4/3.8, and Nano Banana 2.1 models.

## [0.1.0] - 2026-11-24
### Added
- Scoped Workspace API Keys (SHA-256) and interactive in-app Swagger UI.
- Two-Way Telegram Bot Sync alerts and merged Bot Lifecycle Audit History.
- Slack, Discord, and HMAC-signed incoming HTTPS webhook triggers.
- Real-Time In-App Notification Bell and Brevo transactional email delivery.
- GIGW, WCAG 2.1 AA, and VA/CA security & accessibility compliance page.

## [0.0.9] - 2026-11-18
### Added
- Knowledge Base (RAG): collections of PDF, TXT, Markdown, and web page sources with Milvus vector + Postgres full-text search fallback.
- Next.js frontend: marketing site, auth with Google SSO, dashboard, bots, templates, visual workflow editor, analytics, billing, and settings.
- Encrypted Telegram credentials (AES-256-GCM), webhook receiver, SSRF guard, and Supabase RLS workspace bootstrap.
