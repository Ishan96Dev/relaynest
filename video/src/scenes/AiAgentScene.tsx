import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { RN_COLORS } from "../components/UiPrimitives";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { SCENE_BY_ID } from "../data/subtitles";

export const AiAgentScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="Knowledge Base, Agentic AI &amp; Studios"
        title="Grounded AI Agents, Closing Analysis &amp; Thumbnails"
        primaryScreen="screens/knowledge-base.png"
        secondaryScreen="screens/bots-new-ai.png"
        tertiaryScreen="screens/ai-agents.png"
        switchFrame={125}
        thirdSwitchFrame={210}
        accentShift={110}
        features={[
          {
            badge: "Resilient Knowledge Base",
            title: "PDFs, Docs & Watchdog Scraping",
            detail: "Index files or web URLs with stall-proof scraping watchdogs so agents stay grounded in your facts.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Agentic AI Analysis",
            title: "Market Research & 📊 Summary",
            detail: "Every research, NSE/BSE/MSE market, and web search bot ends with a structured 📊 Analysis.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Reference-Photo Studios",
            title: "YouTube Thumbnails & /remix",
            detail: "Upload a reference photo once and generate high-CTR thumbnails, logos, and banners on Telegram.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.aiAgent.captions} />
    </div>
  );
};
