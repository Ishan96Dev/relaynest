import type { Metadata } from "next";
import { ChangelogView } from "@/components/marketing/changelog-view";
import { CHANGELOG_RELEASES, getDynamicWhatsNew } from "@/lib/changelog";

export const metadata: Metadata = {
  title: "Changelog — What's New in RelayNest",
  description:
    "Explore the latest RelayNest releases: OpenAI GPT-6/5.6 and Google Gemini 4/3.8 OCR models, BYOK API key validation, Telegram command auto-fill, reference-photo thumbnails, INR/USD spend limits, browser notifications, and iOS mobile enhancements.",
};

export default function ChangelogPage() {
  const snapshot = getDynamicWhatsNew(6);
  return <ChangelogView releases={CHANGELOG_RELEASES} snapshot={snapshot} />;
}
