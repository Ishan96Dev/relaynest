import { describe, it } from "node:test";
import { expect } from "./expect";
import { CHANGELOG_CATEGORIES, CHANGELOG_RELEASES, getDynamicWhatsNew } from "@/lib/changelog";
import { AGENT_TEMPLATE_COUNTS } from "@/lib/agent-template-counts";
import { AGENT_TEMPLATES, AGENTIC_TEMPLATES } from "@/lib/agent-templates";
import { DOC_RELEASES } from "@/data/docs-versions";
import { APP_VERSION } from "@/lib/app-version";

describe("dynamic changelog & docs release sync", () => {
  it("auto-computes live model, OCR, provider, and template stats for What's New", () => {
    const snap = getDynamicWhatsNew(6);
    expect(snap.latestVersion).toBe(APP_VERSION);
    expect(snap.stats.activeModels >= 25).toBe(true);
    expect(snap.stats.paidModels >= 10).toBe(true);
    expect(snap.stats.ocrAndVisionModels >= 10).toBe(true);
    expect(snap.stats.providerCount >= 4).toBe(true);
    expect(snap.stats.agentTemplates).toBe(AGENT_TEMPLATES.length);
    expect(AGENT_TEMPLATE_COUNTS.total).toBe(AGENT_TEMPLATES.length);
    expect(AGENT_TEMPLATE_COUNTS.agentic).toBe(AGENTIC_TEMPLATES.length);
    expect(snap.stats.newestModelNames.length).toBe(6);
    expect(snap.highlights.length).toBe(6);
  });

  it("ensures every changelog entry has a unique id and valid category", () => {
    const ids = new Set<string>();
    const validCats = new Set<string>(CHANGELOG_CATEGORIES);
    for (const rel of CHANGELOG_RELEASES) {
      expect(rel.items.length > 0).toBe(true);
      for (const item of rel.items) {
        expect(ids.has(item.id)).toBe(false);
        ids.add(item.id);
        expect(validCats.has(item.category)).toBe(true);
        expect(item.title.length > 4).toBe(true);
        expect(item.summary.length > 15).toBe(true);
      }
    }
  });

  it("keeps DOC_RELEASES synced with APP_VERSION while preserving archived versions", () => {
    expect(DOC_RELEASES[0]?.version).toBe(APP_VERSION);
    expect(DOC_RELEASES[0]?.isCurrent).toBe(true);
    expect(DOC_RELEASES.some((r) => r.version === "0.1.0" && !r.isCurrent)).toBe(true);
    expect(DOC_RELEASES.some((r) => r.version === "0.0.9" && !r.isCurrent)).toBe(true);
  });
});
