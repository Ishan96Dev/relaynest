#!/usr/bin/env node
/**
 * RelayNest Automated GitHub Release Notes Generator
 *
 * Syncs with root package.json version and combines:
 *  1. Structured release sections from CHANGELOG.md (Added / Changed / Fixed / Removed / Security)
 *  2. Structured App Feature highlights from frontend/src/lib/changelog.ts
 *  3. Live codebase & git diff inspection (new/modified/removed routes, APIs, migrations, models, commits)
 *
 * Usage:
 *   node scripts/generate-release-notes.mjs [--tag v0.2.0] [--prev-tag v0.1.0] [--output release-notes.md] [--json]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..");

function runGit(args, cwd = REPO_ROOT) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 10 * 1024 * 1024,
    }).trim();
  } catch {
    return "";
  }
}

export function detectRepoSlug(cwd = REPO_ROOT) {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY.trim();
  const remote = runGit(["remote", "get-url", "origin"], cwd);
  const m = remote.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
  return m ? m[1] : "";
}

export function readPackageVersion(cwd = REPO_ROOT) {
  const pkgPath = path.join(cwd, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const version = String(pkg.version || "").trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid SemVer in package.json: "${version}"`);
  }
  return {
    name: String(pkg.name || "relaynest"),
    version,
    tag: `v${version}`,
    isPrerelease: version.includes("-"),
  };
}

/**
 * Finds the previous release tag (excluding currentTag). If no prior semver tag exists,
 * falls back to the commit right before the previous package.json change, or null.
 */
export function detectPreviousRef(currentTag, cwd = REPO_ROOT) {
  const tagsRaw = runGit(["tag", "-l", "v*", "--sort=-v:refname"], cwd);
  const tags = tagsRaw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t && t !== currentTag);
  if (tags.length > 0) {
    return { ref: tags[0], isTag: true };
  }

  // Fallback for very first release: find prior commit where package.json changed
  const pkgCommits = runGit(["log", "--format=%H", "-n", "2", "--", "package.json"], cwd)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (pkgCommits.length >= 2) {
    return { ref: pkgCommits[1], isTag: false };
  }

  // Or root commit if history has multiple commits
  const roots = runGit(["rev-list", "--max-parents=0", "HEAD"], cwd)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (roots.length > 0) {
    const head = runGit(["rev-parse", "HEAD"], cwd);
    if (roots[0] !== head) return { ref: roots[0], isTag: false };
  }
  return { ref: null, isTag: false };
}

/**
 * Extracts the exact release block for `version` (e.g. `## [0.2.0] - 2026-12-05`) from CHANGELOG.md,
 * broken down by Keep-a-Changelog subsection headings (Added, Changed, Fixed, Removed, Deprecated, Security).
 */
export function parseChangelogMarkdown(markdown, version) {
  const normalized = String(markdown || "").replace(/\r\n/g, "\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headerRe = new RegExp(`^##\\s+\\[${escaped}\\](?:\\s*-\\s*(.*))?$`, "m");
  const match = headerRe.exec(normalized);
  if (!match) return null;

  const releasedDate = (match[1] || "").trim();
  const startIdx = match.index + match[0].length;
  const rest = normalized.slice(startIdx);
  const nextSection = rest.search(/^##\s+\[/m);
  const body = (nextSection === -1 ? rest : rest.slice(0, nextSection)).trim();

  const sections = {};
  let current = "Highlights";
  for (const rawLine of body.split("\n")) {
    const heading = rawLine.match(/^###\s+(.+)$/);
    if (heading) {
      current = heading[1].trim();
      if (!sections[current]) sections[current] = [];
      continue;
    }
    const bullet = rawLine.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      if (!sections[current]) sections[current] = [];
      sections[current].push(bullet[1].trim());
    }
  }

  return { version, releasedDate, body, sections };
}

/**
 * Extracts structured release title, summary, and categorized app features for `version`
 * from frontend/src/lib/changelog.ts without requiring TypeScript compilation.
 */
export function parseAppChangelogTs(tsSource, version) {
  const src = String(tsSource || "").replace(/\r\n/g, "\n");
  const releasesStart = src.indexOf("export const CHANGELOG_RELEASES");
  if (releasesStart === -1) return null;
  const body = src.slice(releasesStart);

  // Match either `version: APP_VERSION` (current release) or literal `version: "0.2.0"`
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const literalRe = new RegExp(`version:\\s*"${escaped}"`, "m");
  const appVerRe = /version:\s*APP_VERSION\b/m;

  let m = literalRe.exec(body);
  if (!m) m = appVerRe.exec(body);
  if (!m) return null;

  // Extract this release object block by tracking balanced braces from the opening `{` before match
  const openIdx = body.lastIndexOf("{", m.index);
  if (openIdx === -1) return null;
  let depth = 0;
  let endIdx = -1;
  let inStr = null;
  let esc = false;
  for (let i = openIdx; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === "\\") {
        esc = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) return null;

  const block = body.slice(openIdx, endIdx + 1);
  const titleMatch = block.match(/\btitle:\s*\n?\s*"([^"]+)"/);
  const summaryMatch = block.match(/\bsummary:\s*\n?\s*"([^"]+)"/);

  // Extract individual items inside `items: [ ... ]`
  const itemsIdx = block.indexOf("items:");
  const items = [];
  if (itemsIdx !== -1) {
    const itemsSrc = block.slice(itemsIdx);
    const itemRe = /\{\s*id:\s*"([^"]+)"[\s\S]*?(?=\n\s*\{|\n\s*\])/g;
    let im;
    while ((im = itemRe.exec(itemsSrc)) !== null) {
      const chunk = im[0];
      const itemTitle = chunk.match(/\btitle:\s*\n?\s*"([^"]+)"/)?.[1];
      const itemSummary = chunk.match(/\bsummary:\s*\n?\s*"([^"]+)"/)?.[1];
      const itemCategory = chunk.match(/\bcategory:\s*"([^"]+)"/)?.[1] || "General";
      const itemKind = chunk.match(/\bkind:\s*"([^"]+)"/)?.[1] || "New";
      const itemRoute = chunk.match(/\broute:\s*"([^"]+)"/)?.[1] || "";
      if (itemTitle) {
        items.push({
          id: im[1],
          title: itemTitle,
          summary: itemSummary || "",
          category: itemCategory,
          kind: itemKind,
          route: itemRoute,
        });
      }
    }
  }

  return {
    title: titleMatch?.[1] || "",
    summary: summaryMatch?.[1] || "",
    items,
  };
}

/**
 * Classifies git commits into Added, Changed, Fixed, and Removed buckets.
 */
export function categorizeCommits(commits) {
  const buckets = {
    added: [],
    changed: [],
    fixed: [],
    removed: [],
  };

  for (const commit of commits) {
    const subject = commit.subject.trim();
    if (!subject || /^Merge\s+(pull request|branch)/i.test(subject)) continue;

    if (/^(feat|add)(\([^)]+\))?!?:/i.test(subject) || /\b(add|added|introduce|implement|launch|enable)\b/i.test(subject)) {
      if (/\b(remove|removed|delete|deleted|drop|retire|deprecate)\b/i.test(subject) && !/^(feat|add)/i.test(subject)) {
        buckets.removed.push(commit);
      } else {
        buckets.added.push(commit);
      }
    } else if (/^(fix|bugfix|hotfix)(\([^)]+\))?!?:/i.test(subject) || /\b(fix|fixed|resolve|patch|prevent|repair)\b/i.test(subject)) {
      buckets.fixed.push(commit);
    } else if (/\b(remove|removed|delete|deleted|drop|dropped|retire|retired|deprecate|deprecated)\b/i.test(subject)) {
      buckets.removed.push(commit);
    } else {
      buckets.changed.push(commit);
    }
  }

  return buckets;
}

/**
 * Converts a Next.js App Router file path to a human-readable route path.
 */
export function fileToAppRoute(filePath) {
  const norm = filePath.replace(/\\/g, "/");
  const apiMatch = norm.match(/^frontend\/src\/app\/(api\/.+)\/route\.[jt]sx?$/);
  if (apiMatch) return `/${apiMatch[1]}`;

  const pageMatch = norm.match(/^frontend\/src\/app\/(.*)\/page\.[jt]sx?$/);
  if (pageMatch) {
    const cleaned = pageMatch[1]
      .split("/")
      .filter((seg) => seg && !seg.startsWith("("))
      .join("/");
    return `/${cleaned}`;
  }
  if (/^frontend\/src\/app\/page\.[jt]sx?$/.test(norm)) return "/";
  return null;
}

/**
 * Parses `git diff --name-status` lines into structured codebase change intelligence.
 */
export function analyzeCodebaseDiff(nameStatusLines) {
  const addedFiles = [];
  const modifiedFiles = [];
  const removedFiles = [];

  const pages = { added: [], modified: [], removed: [] };
  const apis = { added: [], modified: [], removed: [] };
  const migrations = [];
  const highlights = new Set();

  for (const raw of nameStatusLines) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\t+/);
    const status = parts[0] || "";
    const filePath = status.startsWith("R") ? parts[2] || parts[1] : parts[1];
    if (!filePath) continue;

    const norm = filePath.replace(/\\/g, "/");
    const kind = status.startsWith("A")
      ? "added"
      : status.startsWith("D")
        ? "removed"
        : "modified";

    if (kind === "added") addedFiles.push(norm);
    else if (kind === "removed") removedFiles.push(norm);
    else modifiedFiles.push(norm);

    const route = fileToAppRoute(norm);
    if (route) {
      if (route.startsWith("/api/")) apis[kind].push(route);
      else pages[kind].push(route);
    }

    if (norm.startsWith("supabase/migrations/") && norm.endsWith(".sql") && kind === "added") {
      migrations.push(path.basename(norm));
    }
    if (norm.includes("model-catalog.ts")) highlights.add("AI Model & Provider Catalog updated");
    if (norm.includes("agent-templates.ts")) highlights.add("AI Agent & Creative Studio templates updated");
    if (norm.includes("docs-versions.ts")) highlights.add("Versioned Documentation guides updated");
    if (norm.startsWith("video/") || norm.includes("relaynest-product-demo.mp4")) {
      highlights.add("Product Walkthrough Video & synced subtitles refreshed");
    }
    if (norm.includes("public/sw.js") || norm.includes("browser-notifications")) {
      highlights.add("Windows & Mobile Browser Push Notifications support");
    }
    if (norm.includes("video-fullscreen")) {
      highlights.add("Cross-browser & iOS Safari video fullscreen support");
    }
    if (norm.includes("changelog")) {
      highlights.add("Product Changelog & Dynamic What's New updated");
    }
    if (norm.startsWith(".github/workflows/")) {
      highlights.add("CI/CD GitHub Actions automation updated");
    }
  }

  return {
    counts: {
      added: addedFiles.length,
      modified: modifiedFiles.length,
      removed: removedFiles.length,
      total: addedFiles.length + modifiedFiles.length + removedFiles.length,
    },
    pages,
    apis,
    migrations,
    removedFiles,
    highlights: [...highlights],
  };
}

function getGitChanges(prevRef, cwd = REPO_ROOT) {
  const range = prevRef ? `${prevRef}..HEAD` : "HEAD";
  const logArgs = prevRef
    ? ["log", "--no-merges", "--format=%h%x1f%s%x1f%an", range]
    : ["log", "--no-merges", "-n", "40", "--format=%h%x1f%s%x1f%an", "HEAD"];
  const logRaw = runGit(logArgs, cwd);
  const commits = logRaw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash, subject, author] = line.split("\x1f");
      return { hash: hash || "", subject: subject || "", author: author || "" };
    });

  const diffLines = prevRef
    ? runGit(["diff", "--name-status", prevRef, "HEAD"], cwd).split(/\r?\n/).filter(Boolean)
    : runGit(["diff-tree", "--no-commit-id", "--name-status", "-r", "HEAD"], cwd).split(/\r?\n/).filter(Boolean);

  const shortStat = prevRef
    ? runGit(["diff", "--shortstat", prevRef, "HEAD"], cwd)
    : "";

  const contributors = [...new Set(commits.map((c) => c.author).filter(Boolean))];

  return { commits, diffLines, shortStat, contributors };
}

export function buildReleaseNotes({
  version,
  tag,
  prevRef,
  prevIsTag = false,
  repoSlug = "",
  changelogMd = "",
  appChangelogTs = "",
  commits = [],
  diffLines = [],
  shortStat = "",
  contributors = [],
}) {
  const parsedMd = parseChangelogMarkdown(changelogMd, version);
  const parsedApp = parseAppChangelogTs(appChangelogTs, version);
  const commitBuckets = categorizeCommits(commits);
  const codebase = analyzeCodebaseDiff(diffLines);

  const releaseTitle = parsedApp?.title
    ? `RelayNest ${tag} — ${parsedApp.title}`
    : `RelayNest ${tag}`;

  const lines = [];
  lines.push(`# ${releaseTitle}`);
  lines.push("");

  if (parsedApp?.summary) {
    lines.push(parsedApp.summary);
    lines.push("");
  }

  // Metadata summary banner
  const dateStr = parsedMd?.releasedDate || new Date().toISOString().slice(0, 10);
  const metaBits = [
    `**Version:** \`${tag}\``,
    `**Date:** ${dateStr}`,
    prevRef ? `**Previous:** \`${prevIsTag ? prevRef : prevRef.slice(0, 7)}\`` : null,
    commits.length > 0 ? `**Commits:** ${commits.length}` : null,
    codebase.counts.total > 0
      ? `**Files:** +${codebase.counts.added} added · ~${codebase.counts.modified} changed · -${codebase.counts.removed} removed`
      : null,
  ].filter(Boolean);
  lines.push(`> ${metaBits.join(" · ")}`);
  lines.push("");

  // 1. Detailed Changelog (Added / Changed / Fixed / Removed / Security)
  if (parsedMd && Object.keys(parsedMd.sections).length > 0) {
    lines.push("## 📋 Detailed Changelog");
    lines.push("");
    const sectionEmoji = {
      Added: "✨",
      Changed: "🔄",
      Improved: "⚡",
      Fixed: "🐛",
      Removed: "🗑️",
      Deprecated: "⚠️",
      Security: "🔐",
    };
    const orderedKeys = [
      "Added",
      "Changed",
      "Improved",
      "Fixed",
      "Removed",
      "Deprecated",
      "Security",
      ...Object.keys(parsedMd.sections).filter(
        (k) => !["Added", "Changed", "Improved", "Fixed", "Removed", "Deprecated", "Security"].includes(k),
      ),
    ];
    for (const key of orderedKeys) {
      const items = parsedMd.sections[key];
      if (!items || items.length === 0) continue;
      const icon = sectionEmoji[key] || "•";
      lines.push(`### ${icon} ${key}`);
      for (const item of items) {
        lines.push(`- ${item}`);
      }
      lines.push("");
    }
  }

  // 2. App Features Breakdown (from frontend/src/lib/changelog.ts)
  if (parsedApp && parsedApp.items.length > 0) {
    lines.push("## 🚀 App Features & Enhancements");
    lines.push("");
    const byCategory = new Map();
    for (const item of parsedApp.items) {
      if (!byCategory.has(item.category)) byCategory.set(item.category, []);
      byCategory.get(item.category).push(item);
    }
    for (const [cat, items] of byCategory.entries()) {
      lines.push(`### ${cat}`);
      for (const item of items) {
        const badge = item.kind === "New" ? "🆕" : item.kind === "Fixed" ? "🛠️" : "✨";
        const routeNote = item.route ? ` (\`${item.route}\`)` : "";
        lines.push(`- ${badge} **${item.title}**${routeNote} — ${item.summary}`);
      }
      lines.push("");
    }
  }

  // 3. What's New in the Codebase (Routes, APIs, Migrations, Removed Files)
  lines.push("## 🧩 What's New in the Codebase");
  lines.push("");
  if (shortStat) {
    lines.push(`**Diff Summary:** ${shortStat}`);
    lines.push("");
  }

  if (codebase.highlights.length > 0) {
    lines.push("### Key Subsystems Updated");
    for (const h of codebase.highlights) {
      lines.push(`- ${h}`);
    }
    lines.push("");
  }

  if (codebase.pages.added.length > 0 || codebase.pages.removed.length > 0) {
    lines.push("### App Routes & Pages");
    for (const r of [...new Set(codebase.pages.added)].sort()) {
      lines.push(`- **Added:** \`${r}\``);
    }
    for (const r of [...new Set(codebase.pages.removed)].sort()) {
      lines.push(`- **Removed:** \`${r}\``);
    }
    lines.push("");
  }

  if (codebase.apis.added.length > 0 || codebase.apis.modified.length > 0 || codebase.apis.removed.length > 0) {
    lines.push("### API Endpoints");
    for (const r of [...new Set(codebase.apis.added)].sort()) {
      lines.push(`- **Added:** \`${r}\``);
    }
    for (const r of [...new Set(codebase.apis.modified)].sort().slice(0, 15)) {
      lines.push(`- **Updated:** \`${r}\``);
    }
    for (const r of [...new Set(codebase.apis.removed)].sort()) {
      lines.push(`- **Removed:** \`${r}\``);
    }
    lines.push("");
  }

  if (codebase.migrations.length > 0) {
    lines.push("### Database Migrations (`supabase/migrations/`)");
    for (const m of codebase.migrations.sort()) {
      lines.push(`- \`${m}\``);
    }
    lines.push("");
  }

  if (codebase.removedFiles.length > 0) {
    lines.push("### Removed Files");
    for (const f of codebase.removedFiles.slice(0, 20)) {
      lines.push(`- \`${f}\``);
    }
    if (codebase.removedFiles.length > 20) {
      lines.push(`- _…and ${codebase.removedFiles.length - 20} more removed files_`);
    }
    lines.push("");
  }

  // 4. Commit History Grouped by Type
  const totalCategorized =
    commitBuckets.added.length +
    commitBuckets.changed.length +
    commitBuckets.fixed.length +
    commitBuckets.removed.length;

  if (totalCategorized > 0) {
    lines.push("## 📝 Commit Summary");
    lines.push("");
    const groups = [
      ["✨ Added", commitBuckets.added],
      ["🔄 Changed & Improved", commitBuckets.changed],
      ["🐛 Fixed", commitBuckets.fixed],
      ["🗑️ Removed & Deprecated", commitBuckets.removed],
    ];
    for (const [label, list] of groups) {
      if (list.length === 0) continue;
      lines.push(`### ${label}`);
      for (const c of list.slice(0, 25)) {
        const sha = repoSlug ? `[\`${c.hash}\`](https://github.com/${repoSlug}/commit/${c.hash})` : `\`${c.hash}\``;
        lines.push(`- ${c.subject} (${sha})`);
      }
      if (list.length > 25) {
        lines.push(`- _…and ${list.length - 25} more commits_`);
      }
      lines.push("");
    }
  }

  // 5. Contributors & Compare Link
  if (contributors.length > 0) {
    lines.push(`**Contributors:** ${contributors.join(", ")}`);
    lines.push("");
  }
  if (repoSlug && prevRef) {
    const compareFrom = prevIsTag ? prevRef : prevRef.slice(0, 10);
    lines.push(`**Full Changelog:** https://github.com/${repoSlug}/compare/${compareFrom}...${tag}`);
    lines.push("");
  }

  return {
    title: releaseTitle,
    markdown: lines.join("\n").trim() + "\n",
  };
}

function parseCliArgs(argv) {
  const opts = { tag: "", prevTag: "", output: "", repo: "", json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tag" && argv[i + 1]) opts.tag = argv[++i];
    else if (a === "--prev-tag" && argv[i + 1]) opts.prevTag = argv[++i];
    else if (a === "--output" && argv[i + 1]) opts.output = argv[++i];
    else if (a === "--repo" && argv[i + 1]) opts.repo = argv[++i];
    else if (a === "--json") opts.json = true;
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const pkg = readPackageVersion(REPO_ROOT);
  const tag = opts.tag || pkg.tag;
  const version = tag.replace(/^v/, "");

  const prev = opts.prevTag
    ? { ref: opts.prevTag, isTag: true }
    : detectPreviousRef(tag, REPO_ROOT);
  const repoSlug = opts.repo || detectRepoSlug(REPO_ROOT);

  const changelogPath = path.join(REPO_ROOT, "CHANGELOG.md");
  const changelogMd = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, "utf8") : "";

  const appChangelogPath = path.join(REPO_ROOT, "frontend", "src", "lib", "changelog.ts");
  const appChangelogTs = fs.existsSync(appChangelogPath) ? fs.readFileSync(appChangelogPath, "utf8") : "";

  const git = getGitChanges(prev.ref, REPO_ROOT);
  const built = buildReleaseNotes({
    version,
    tag,
    prevRef: prev.ref,
    prevIsTag: prev.isTag,
    repoSlug,
    changelogMd,
    appChangelogTs,
    commits: git.commits,
    diffLines: git.diffLines,
    shortStat: git.shortStat,
    contributors: git.contributors,
  });

  if (opts.output) {
    const outPath = path.resolve(REPO_ROOT, opts.output);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, built.markdown, "utf8");
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          version,
          tag,
          prevRef: prev.ref,
          prevIsTag: prev.isTag,
          isPrerelease: pkg.isPrerelease,
          repoSlug,
          title: built.title,
          output: opts.output || null,
        },
        null,
        2,
      ),
    );
  } else if (!opts.output) {
    process.stdout.write(built.markdown);
  } else {
    console.log(`Generated release notes for ${tag} -> ${opts.output}`);
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();

if (isDirectRun) {
  main();
}
