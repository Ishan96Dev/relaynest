import { describe, it } from "node:test";
import { expect } from "./expect";
import {
  analyzeCodebaseDiff,
  buildReleaseNotes,
  categorizeCommits,
  fileToAppRoute,
  parseAppChangelogTs,
  parseChangelogMarkdown,
  readPackageVersion,
} from "../../scripts/generate-release-notes.mjs";

describe("automated GitHub release notes generator", () => {
  it("reads and validates package.json SemVer into a synced v-prefixed tag", () => {
    const pkg = readPackageVersion();
    expect(pkg.tag).toBe(`v${pkg.version}`);
    expect(/^\d+\.\d+\.\d+/.test(pkg.version)).toBe(true);
    expect(pkg.isPrerelease).toBe(pkg.version.includes("-"));
  });

  it("extracts Added, Changed, Fixed, and Removed sections for the target version from CHANGELOG.md", () => {
    const sampleMd = `# Changelog

## [0.3.0] - 2026-12-20
### Added
- New Voice Agents for Telegram
### Changed
- Upgraded workflow scheduler
### Fixed
- Fixed retry backoff timer
### Removed
- Removed legacy v0 webhook endpoint

## [0.2.0] - 2026-12-05
### Added
- Earlier feature
`;
    const parsed = parseChangelogMarkdown(sampleMd, "0.3.0");
    expect(Boolean(parsed)).toBe(true);
    expect(parsed?.releasedDate).toBe("2026-12-20");
    expect(parsed?.sections.Added).toEqual(["New Voice Agents for Telegram"]);
    expect(parsed?.sections.Changed).toEqual(["Upgraded workflow scheduler"]);
    expect(parsed?.sections.Fixed).toEqual(["Fixed retry backoff timer"]);
    expect(parsed?.sections.Removed).toEqual(["Removed legacy v0 webhook endpoint"]);
  });

  it("extracts structured app release highlights from frontend/src/lib/changelog.ts", () => {
    const sampleTs = `
export const CHANGELOG_RELEASES = [
  {
    version: APP_VERSION,
    tag: "v0.3.0",
    title: "Voice Agents & Auto Releases",
    releasedAt: "December 2026",
    isLatest: true,
    summary: "Adds automated GitHub releases and voice agents.",
    items: [
      {
        id: "voice-agents",
        title: "Voice Agents",
        summary: "Answer Telegram voice notes automatically.",
        category: "Telegram & Agents",
        kind: "New",
        route: "/ai",
      },
    ],
  },
];
`;
    const parsed = parseAppChangelogTs(sampleTs, "0.3.0");
    expect(parsed?.title).toBe("Voice Agents & Auto Releases");
    expect(parsed?.items.length).toBe(1);
    expect(parsed?.items[0]?.route).toBe("/ai");
  });

  it("categorizes commits into Added, Changed, Fixed, and Removed while skipping merges", () => {
    const buckets = categorizeCommits([
      { hash: "aaaa111", subject: "feat(ai): add GPT-6.2 Astra model", author: "Dev" },
      { hash: "bbbb222", subject: "fix(ios): repair video fullscreen on Safari", author: "Dev" },
      { hash: "cccc333", subject: "chore: remove deprecated gpt-4o slug", author: "Dev" },
      { hash: "dddd444", subject: "refactor(ui): polish dashboard spacing", author: "Dev" },
      { hash: "eeee555", subject: "Merge pull request #42 from feature/x", author: "Dev" },
    ]);
    expect(buckets.added.length).toBe(1);
    expect(buckets.fixed.length).toBe(1);
    expect(buckets.removed.length).toBe(1);
    expect(buckets.changed.length).toBe(1);
  });

  it("analyzes codebase diffs into pages, API routes, migrations, removed files, and highlights", () => {
    expect(fileToAppRoute("frontend/src/app/(marketing)/changelog/page.tsx")).toBe("/changelog");
    expect(fileToAppRoute("frontend/src/app/api/v1/analytics/budget/route.ts")).toBe("/api/v1/analytics/budget");

    const diff = analyzeCodebaseDiff([
      "A\tfrontend/src/app/(marketing)/changelog/page.tsx",
      "A\tfrontend/src/app/api/v1/analytics/budget/route.ts",
      "M\tbackend/src/server/ai/model-catalog.ts",
      "A\tsupabase/migrations/20260101003000_latest_openai_gemini_models.sql",
      "D\tfrontend/src/legacy/old-banner.tsx",
      "A\t.github/workflows/release.yml",
    ]);

    expect(diff.counts.added).toBe(4);
    expect(diff.counts.modified).toBe(1);
    expect(diff.counts.removed).toBe(1);
    expect(diff.pages.added).toEqual(["/changelog"]);
    expect(diff.apis.added).toEqual(["/api/v1/analytics/budget"]);
    expect(diff.migrations).toEqual(["20260101003000_latest_openai_gemini_models.sql"]);
    expect(diff.removedFiles).toEqual(["frontend/src/legacy/old-banner.tsx"]);
    expect(diff.highlights.includes("CI/CD GitHub Actions automation updated")).toBe(true);
  });

  it("assembles complete GitHub Release Markdown with compare link and removed section", () => {
    const built = buildReleaseNotes({
      version: "0.3.0",
      tag: "v0.3.0",
      prevRef: "v0.2.0",
      prevIsTag: true,
      repoSlug: "Ishan96Dev/relaynest",
      changelogMd: "## [0.3.0] - 2026-12-20\n### Added\n- Feature A\n### Removed\n- Old Widget\n",
      commits: [{ hash: "1234abc", subject: "feat: add Feature A", author: "Ishan" }],
      diffLines: ["A\tfrontend/src/app/(marketing)/new-page/page.tsx", "D\told-file.ts"],
      shortStat: "2 files changed, 100 insertions(+), 20 deletions(-)",
      contributors: ["Ishan"],
    });

    expect(built.title).toBe("RelayNest v0.3.0");
    expect(built.markdown.includes("## 📋 Detailed Changelog")).toBe(true);
    expect(built.markdown.includes("### 🗑️ Removed")).toBe(true);
    expect(built.markdown.includes("### Removed Files")).toBe(true);
    expect(built.markdown.includes("https://github.com/Ishan96Dev/relaynest/compare/v0.2.0...v0.3.0")).toBe(true);
  });
});
