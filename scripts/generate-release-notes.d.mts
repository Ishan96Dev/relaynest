export const REPO_ROOT: string;

export interface PackageVersionInfo {
  name: string;
  version: string;
  tag: string;
  isPrerelease: boolean;
}

export interface ParsedChangelogMd {
  version: string;
  releasedDate: string;
  body: string;
  sections: Record<string, string[]>;
}

export interface ParsedAppChangelogItem {
  id: string;
  title: string;
  summary: string;
  category: string;
  kind: string;
  route: string;
}

export interface ParsedAppChangelog {
  title: string;
  summary: string;
  items: ParsedAppChangelogItem[];
}

export interface CommitEntry {
  hash: string;
  subject: string;
  author: string;
}

export interface CategorizedCommits {
  added: CommitEntry[];
  changed: CommitEntry[];
  fixed: CommitEntry[];
  removed: CommitEntry[];
}

export interface CodebaseDiffSummary {
  counts: { added: number; modified: number; removed: number; total: number };
  pages: { added: string[]; modified: string[]; removed: string[] };
  apis: { added: string[]; modified: string[]; removed: string[] };
  migrations: string[];
  removedFiles: string[];
  highlights: string[];
}

export function detectRepoSlug(cwd?: string): string;
export function readPackageVersion(cwd?: string): PackageVersionInfo;
export function detectPreviousRef(currentTag: string, cwd?: string): { ref: string | null; isTag: boolean };
export function parseChangelogMarkdown(markdown: string, version: string): ParsedChangelogMd | null;
export function parseAppChangelogTs(tsSource: string, version: string): ParsedAppChangelog | null;
export function categorizeCommits(commits: CommitEntry[]): CategorizedCommits;
export function fileToAppRoute(filePath: string): string | null;
export function analyzeCodebaseDiff(nameStatusLines: string[]): CodebaseDiffSummary;
export function buildReleaseNotes(input: {
  version: string;
  tag: string;
  prevRef?: string | null;
  prevIsTag?: boolean;
  repoSlug?: string;
  changelogMd?: string;
  appChangelogTs?: string;
  commits?: CommitEntry[];
  diffLines?: string[];
  shortStat?: string;
  contributors?: string[];
}): { title: string; markdown: string };
