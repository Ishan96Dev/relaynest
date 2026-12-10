"use client";

import {
  ArrowRight, BarChart3, BellRing, Bot, Calendar, CheckCircle2, Cpu, Image as ImageIcon,
  Search, ShieldCheck, Sparkles, Tag, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import {
  CHANGELOG_CATEGORIES,
  type ChangelogCategory,
  type ChangeKind,
  type ChangelogRelease,
  type DynamicWhatsNewSnapshot,
} from "@/lib/changelog-types";
import { cn } from "@/lib/utils";

const CATEGORY_META: Record<ChangelogCategory, { icon: LucideIcon; tone: TileTone }> = {
  "AI Models": { icon: Cpu, tone: "primary" },
  "Telegram & Agents": { icon: Bot, tone: "info" },
  "Creative Studio": { icon: ImageIcon, tone: "amber" },
  "Analytics & Limits": { icon: BarChart3, tone: "success" },
  "Notifications & UX": { icon: BellRing, tone: "warning" },
  "Security & Infra": { icon: ShieldCheck, tone: "info" },
};

const KIND_BADGE: Record<ChangeKind, "primary" | "info" | "success"> = {
  New: "primary",
  Improved: "info",
  Fixed: "success",
};

export function ChangelogView({
  releases,
  snapshot,
}: {
  releases: ChangelogRelease[];
  snapshot: DynamicWhatsNewSnapshot;
}) {
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<"All" | ChangelogCategory>("All");

  const filteredReleases = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return releases.map((rel) => {
      const items = rel.items.filter((item) => {
        const catOk = category === "All" || item.category === category;
        if (!catOk) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (item.highlights ?? []).some((h) => h.toLowerCase().includes(q)) ||
          rel.version.toLowerCase().includes(q)
        );
      });
      return { ...rel, items };
    }).filter((rel) => rel.items.length > 0);
  }, [query, category, releases]);

  const totalMatches = filteredReleases.reduce((acc, r) => acc + r.items.length, 0);

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-10 sm:px-6 sm:py-14 lg:py-16">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-primary/35 bg-surface/85 p-6 shadow-[0_0_80px_-30px_rgb(var(--rn-primary))] sm:p-10">
        <div
          className="pointer-events-none absolute -right-20 -top-20 size-64 rounded-full bg-primary/15 blur-3xl"
          aria-hidden
        />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="primary" className="rounded-full px-3 py-1">
                <Sparkles className="size-3.5" aria-hidden /> Product Changelog
              </Badge>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-400">
                <Tag className="size-3" aria-hidden /> Latest {snapshot.latestTag}
              </span>
            </div>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-5xl">
              Every New Feature &amp; Release
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-foreground/80 sm:text-base">
              Track everything shipped across RelayNest — new OpenAI &amp; Gemini models, Telegram AI automation, Creative Studios, spend guardrails, notifications, and mobile improvements.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <ButtonLink href="/docs" prefetch={false} variant="subtle" size="md" className="w-full sm:w-auto">
              Read {snapshot.latestTag} Docs
            </ButtonLink>
            <ButtonLink href="/signup" prefetch={false} size="md" className="w-full sm:w-auto">
              Try Latest Free <ArrowRight className="size-4" aria-hidden />
            </ButtonLink>
          </div>
        </div>

        {/* Dynamic Live Platform Counters */}
        <div className="relative mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [String(snapshot.stats.activeModels), "Active AI Models"],
            [String(snapshot.stats.ocrAndVisionModels), "Vision & OCR Models"],
            [`${snapshot.stats.agentTemplates}+`, "AI Agent Templates"],
            [String(releases.length), "Published Releases"],
          ].map(([num, label]) => (
            <div
              key={label}
              className="rounded-2xl border border-border/80 bg-surface-2/85 px-4 py-3 text-center sm:text-left"
            >
              <p className="text-xl font-extrabold text-lavender sm:text-2xl">{num}</p>
              <p className="mt-0.5 text-xs font-medium text-muted">{label}</p>
            </div>
          ))}
        </div>

        {/* Search + Category Filter Pills */}
        <div className="relative mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search releases (e.g. GPT-6, Gemini, OCR, spend limit, iOS, /describe)..."
              aria-label="Search changelog entries"
              className="h-11 w-full rounded-xl border border-border bg-surface-2/90 pl-10 pr-4 text-sm text-foreground placeholder:text-muted focus:border-lavender focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <span className="text-xs font-semibold text-muted sm:shrink-0">
            Showing {totalMatches} update{totalMatches === 1 ? "" : "s"}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Filter changelog by category"
          className="rn-touch-scroll relative mt-4 flex gap-2 overflow-x-auto pb-1 no-scrollbar"
        >
          {(["All", ...CHANGELOG_CATEGORIES] as Array<"All" | ChangelogCategory>).map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat)}
                className={cn(
                  "shrink-0 snap-start rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                  active
                    ? "border-lavender bg-primary/20 text-lavender"
                    : "border-border/80 bg-surface-2/80 text-foreground/75 hover:border-lavender/50 hover:text-foreground",
                )}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* Release Timeline */}
      <div className="mt-10 space-y-10">
        {filteredReleases.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-base font-bold">No changelog entries match &ldquo;{query}&rdquo;</p>
            <p className="mt-1 text-sm text-muted">
              Try clearing your search or switching back to &ldquo;All&rdquo; categories.
            </p>
          </Card>
        ) : (
          filteredReleases.map((release) => (
            <section
              key={release.version}
              id={`release-${release.version}`}
              aria-labelledby={`release-heading-${release.version}`}
              className="relative"
            >
              {/* Release Header */}
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={release.isLatest ? "primary" : "info"} className="rounded-full px-3 py-1 font-mono">
                      {release.tag}
                    </Badge>
                    {release.isLatest && (
                      <Badge tone="success" dot>
                        Latest Release
                      </Badge>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                      <Calendar className="size-3.5" aria-hidden />
                      {release.releasedAt}
                    </span>
                  </div>
                  <h2
                    id={`release-heading-${release.version}`}
                    className="mt-2.5 text-xl font-extrabold tracking-tight sm:text-2xl"
                  >
                    {release.title}
                  </h2>
                  <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-foreground/80">
                    {release.summary}
                  </p>
                </div>
              </div>

              {/* Release Items */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {release.items.map((item) => {
                  const meta = CATEGORY_META[item.category];
                  const Icon = meta.icon;
                  return (
                    <article
                      key={item.id}
                      id={item.id}
                      className="card rn-touch-card flex scroll-mt-24 flex-col p-5 transition hover:border-lavender/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <IconTile tone={meta.tone} size="md">
                          <Icon aria-hidden />
                        </IconTile>
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Badge tone={KIND_BADGE[item.kind]} className="rounded-full px-2.5 py-0.5 text-[10px]">
                            {item.kind}
                          </Badge>
                          <span className="rounded-full border border-border/80 bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">
                            {item.category}
                          </span>
                        </div>
                      </div>

                      <h3 className="mt-3.5 text-base font-bold leading-snug text-foreground">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-foreground/80">
                        {item.summary}
                      </p>

                      {item.highlights && item.highlights.length > 0 && (
                        <ul className="mt-3.5 space-y-1.5 border-t border-border/50 pt-3 text-xs text-foreground/80">
                          {item.highlights.map((bullet) => (
                            <li key={bullet} className="flex items-start gap-2">
                              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-hidden />
                              <span>{bullet}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {item.route && (
                        <div className="mt-auto pt-4">
                          <Link
                            href={item.route}
                            prefetch={false}
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-lavender transition hover:translate-x-0.5 hover:underline"
                          >
                            {item.routeLabel ?? "Explore feature"} <ArrowRight className="size-3.5" aria-hidden />
                          </Link>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
