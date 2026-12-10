"use client";

import {
  ArrowRight, BarChart3, BellRing, Bot, Cpu, Image as ImageIcon, ShieldCheck, Sparkles, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Reveal } from "@/components/motion/reveal";
import { SplitText } from "@/components/motion/split-text";
import { SpotlightCard } from "@/components/motion/spotlight-card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import {
  type ChangelogCategory,
  type ChangeKind,
  type DynamicWhatsNewSnapshot,
} from "@/lib/changelog-types";
import { cn } from "@/lib/utils";

const CATEGORY_STYLE: Record<ChangelogCategory, { icon: LucideIcon; tone: TileTone }> = {
  "AI Models": { icon: Cpu, tone: "primary" },
  "Telegram & Agents": { icon: Bot, tone: "info" },
  "Creative Studio": { icon: ImageIcon, tone: "amber" },
  "Analytics & Limits": { icon: BarChart3, tone: "success" },
  "Notifications & UX": { icon: BellRing, tone: "warning" },
  "Security & Infra": { icon: ShieldCheck, tone: "info" },
};

const KIND_TONE: Record<ChangeKind, "primary" | "info" | "success"> = {
  New: "primary",
  Improved: "info",
  Fixed: "success",
};

export function WhatsNewSection({ snapshot }: { snapshot: DynamicWhatsNewSnapshot }) {
  const [selectedCategory, setSelectedCategory] = React.useState<"All" | ChangelogCategory>("All");

  const availableCategories = React.useMemo(() => {
    const cats = new Set<ChangelogCategory>();
    snapshot.highlights.forEach((h) => cats.add(h.category));
    return ["All", ...Array.from(cats)] as Array<"All" | ChangelogCategory>;
  }, [snapshot.highlights]);

  const visibleItems = React.useMemo(() => {
    if (selectedCategory === "All") return snapshot.highlights;
    return snapshot.highlights.filter((h) => h.category === selectedCategory);
  }, [snapshot.highlights, selectedCategory]);

  return (
    <section
      id="whats-new"
      aria-labelledby="whats-new-heading"
      className="mx-auto max-w-[1280px] scroll-mt-24 px-4 py-16 sm:px-6 lg:py-24"
    >
      <div className="relative overflow-hidden rounded-3xl border border-primary/35 bg-surface/80 p-5 shadow-[0_0_90px_-36px_rgb(var(--rn-primary))] sm:p-8 lg:p-10">
        {/* Subtle ambient accent */}
        <div
          className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-primary/15 blur-3xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-24 -left-24 size-64 rounded-full bg-info/10 blur-3xl"
          aria-hidden
        />

        {/* Header Row */}
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="primary" className="rounded-full px-3 py-1">
                <Sparkles className="size-3.5" aria-hidden /> What&apos;s New · {snapshot.latestTag}
              </Badge>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-400">
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                Auto-synced · {snapshot.latestReleasedAt}
              </span>
            </div>
            <h2
              id="whats-new-heading"
              className="mt-3 text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl"
            >
              <SplitText text="Recently Shipped in" />{" "}
              <SplitText text="RelayNest" rainbow delay={180} />
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-foreground/80 sm:text-base">
              Always up to date with our latest active models, creative studios, spend guardrails, and Telegram AI capabilities.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <ButtonLink href="/changelog" prefetch={false} size="md" className="w-full sm:w-auto">
              Full Changelog <ArrowRight className="size-4" aria-hidden />
            </ButtonLink>
            <ButtonLink href="/docs" prefetch={false} variant="outline" size="md" className="w-full border-lavender/50 sm:w-auto">
              Read {snapshot.latestTag} Docs
            </ButtonLink>
          </div>
        </div>

        {/* Live Auto-Updated Platform Strip */}
        <div className="relative mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            [`${snapshot.stats.activeModels} Active Models`, `${snapshot.stats.providerCount} AI providers ready`],
            [`${snapshot.stats.ocrAndVisionModels} Vision & OCR`, "GPT-6, Gemini 4 & NVIDIA"],
            [`${snapshot.stats.agentTemplates}+ AI Templates`, `${snapshot.stats.agenticTemplates} Agentic & Creative`],
            ["INR ₹ & USD $", "Hard spend limits + alerts"],
          ].map(([value, sub]) => (
            <div
              key={value}
              className="rounded-2xl border border-border/80 bg-surface-2/85 px-3.5 py-3 transition hover:border-lavender/50"
            >
              <p className="text-sm font-extrabold text-foreground sm:text-base">{value}</p>
              <p className="mt-0.5 text-[11px] text-muted sm:text-xs">{sub}</p>
            </div>
          ))}
        </div>

        {/* Dynamic Model Ticker Pills */}
        {snapshot.stats.newestModelNames.length > 0 && (
          <div className="relative mt-4 flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar rn-touch-scroll">
            <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-lavender">
              Latest Models:
            </span>
            {snapshot.stats.newestModelNames.map((name) => (
              <Link
                key={name}
                href="/ai/models"
                prefetch={false}
                className="shrink-0 snap-start rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-foreground/90 transition hover:border-lavender hover:bg-primary/20"
              >
                {name}
              </Link>
            ))}
          </div>
        )}

        {/* Interactive Category Filter Chips (Touch-Scrollable on Mobile) */}
        <div
          role="tablist"
          aria-label="Filter recent features by category"
          className="rn-touch-scroll relative mt-5 flex gap-2 overflow-x-auto pb-1 no-scrollbar"
        >
          {availableCategories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={cn(
                  "shrink-0 snap-start rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                  active
                    ? "border-lavender bg-primary/20 text-lavender shadow-[0_0_16px_-6px_rgb(var(--rn-primary))]"
                    : "border-border/80 bg-surface-2/75 text-foreground/75 hover:border-lavender/50 hover:text-foreground",
                )}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Highlight Cards Grid */}
        <ul className="relative mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item, idx) => {
            const style = CATEGORY_STYLE[item.category];
            const Icon = style.icon;
            return (
              <Reveal as="li" key={item.id} delay={(idx % 3) * 70}>
                <SpotlightCard className="rn-touch-card flex h-full flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <IconTile tone={style.tone} size="md">
                      <Icon aria-hidden />
                    </IconTile>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={KIND_TONE[item.kind]} className="rounded-full px-2.5 py-0.5 text-[10px]">
                        {item.kind}
                      </Badge>
                      <span className="rounded-full border border-border/80 bg-surface-2/80 px-2 py-0.5 text-[10px] font-semibold text-muted">
                        {item.category}
                      </span>
                    </div>
                  </div>

                  <h3 className="mt-3.5 text-base font-bold leading-snug text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 flex-1 text-xs leading-relaxed text-foreground/75 sm:text-[13px]">
                    {item.summary}
                  </p>

                  <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                    <Link
                      href={`/changelog#${item.id}`}
                      prefetch={false}
                      className="text-xs font-semibold text-muted transition hover:text-lavender"
                    >
                      Release details
                    </Link>
                    {item.route && (
                      <Link
                        href={item.route}
                        prefetch={false}
                        className="inline-flex items-center gap-1 text-xs font-bold text-lavender transition hover:translate-x-0.5"
                      >
                        {item.routeLabel ?? "Open"} <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    )}
                  </div>
                </SpotlightCard>
              </Reveal>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
