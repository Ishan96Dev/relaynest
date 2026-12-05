import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { RN_COLORS } from "../components/UiPrimitives";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { SCENE_BY_ID } from "../data/subtitles";

export const TemplatesScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="Bot &amp; Creative Studio Templates"
        title="Launch Support, Research &amp; Thumbnail Studios"
        primaryScreen="screens/templates.png"
        secondaryScreen="screens/bots-new-ai.png"
        switchFrame={165}
        accentShift={-60}
        features={[
          {
            badge: "Proven Starters",
            title: "Support, FAQ & Market Bots",
            detail: "Launch support desks, auto-FAQs, NSE/BSE research bots, and lead capture flows immediately.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Creative Studios",
            title: "Reference-Photo Thumbnails",
            detail: "Attach a face or product photo to generate YouTube thumbnails, posters, and /remix edits.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "AI Auto-Fill Wizard",
            title: "Customize in 1 Click",
            detail: "Let AI auto-fill instructions, greetings, and slash commands before publishing to Telegram.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.templates.captions} />
    </div>
  );
};
