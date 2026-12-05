import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { RN_COLORS } from "../components/UiPrimitives";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { SCENE_BY_ID } from "../data/subtitles";

export const AiStudioScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="OpenAI, Gemini &amp; NVIDIA Catalog"
        title="Latest LLM, Vision, OCR &amp; BYOK API Keys"
        primaryScreen="screens/ai-models.png"
        secondaryScreen="screens/ai-playground.png"
        switchFrame={165}
        accentShift={70}
        features={[
          {
            badge: "Active Flagships + OCR",
            title: "GPT-6/5.6, Gemini 4 & NVIDIA",
            detail: "Run text, multimodal, OCR, and image generation models including Nano Banana 2.1 & GPT-Image-2.6.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Live Key Verification",
            title: "Verified Paid Provider Badges",
            detail: "Add OpenAI or Gemini keys with instant Active / Invalid / Quota visual checks across your workspace.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Playground Auto-Fill",
            title: "Slash Commands & Vision Chat",
            detail: "Type / for instant prompt templates, upload images for OCR, and test Knowledge Base replies live.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.aiStudio.captions} />
    </div>
  );
};
