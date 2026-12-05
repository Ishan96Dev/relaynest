import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { RN_COLORS } from "../components/UiPrimitives";
import { SCENE_BY_ID } from "../data/subtitles";

export const ManageBotScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="Commands, Auto-Fill &amp; Live Sync"
        title="Smart Slash Commands &amp; Image Auto-Prompting"
        primaryScreen="screens/bot-detail.png"
        secondaryScreen="screens/bot-detail-commands.png"
        switchFrame={155}
        accentShift={115}
        features={[
          {
            badge: "Slash Auto-Fill",
            title: "/describe, /ocr & /thumbnail",
            detail: "Tap any command to prefill ready prompts on Telegram, Playground, and the AI Agent Wizard.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Image-to-Prompt AI",
            title: "Upload Photo + Command",
            detail: "Attach an image with /describe or /ocr and the LLM reads it to draft a tailored prompt automatically.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Two-Way Telegram Sync",
            title: "Profile, Commands & Console",
            detail: "Edit avatars, greetings, and fallback replies with automatic BotFather sync and live testing.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.manageBot.captions} />
    </div>
  );
};
