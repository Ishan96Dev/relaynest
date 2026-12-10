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
