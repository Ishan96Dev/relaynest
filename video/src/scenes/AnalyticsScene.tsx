import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { RN_COLORS } from "../components/UiPrimitives";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { SCENE_BY_ID } from "../data/subtitles";

export const AnalyticsScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="INR/USD Analytics &amp; Hard Spend Limits"
        title="Meter Tokens &amp; Enforce Paid Model Budgets"
        primaryScreen="screens/analytics.png"
        secondaryScreen="screens/analytics-budget.png"
        tertiaryScreen="screens/settings-billing.png"
        switchFrame={120}
        thirdSwitchFrame={225}
        accentShift={-40}
        features={[
          {
            badge: "Dual-Currency Metering",
            title: "Tokens & Cost in INR ₹ & USD $",
            detail: "Track exact input/output tokens and spend per paid OpenAI or Gemini model in real time.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Hard Budget Guardrail",
            title: "Auto-Stop + Multi-Channel Alert",
            detail: "When a paid limit is reached, execution halts immediately with Email, In-App, Browser & Telegram notices.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Simple Workspace Plans",
            title: "Free, Pro & Business (INR / UPI)",
            detail: "Start free or upgrade via Card, NetBanking, or UPI QR with instant plan enforcement.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.analytics.captions} />
    </div>
  );
};
