import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { RN_COLORS } from "../components/UiPrimitives";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { SCENE_BY_ID } from "../data/subtitles";

export const DashboardScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="Overview, Bell &amp; Browser Push"
        title="Your Entire Bot Workspace at a Glance"
        primaryScreen="screens/dashboard.png"
        secondaryScreen="screens/notifications-bell.png"
        tertiaryScreen="screens/settings-notifications.png"
        switchFrame={130}
        thirdSwitchFrame={210}
        accentShift={40}
        features={[
          {
            badge: "Live Snapshot",
            title: "Active Bots & Messages",
            detail: "Track live bots, Google SSO workspaces, answered messages, and execution trends at a glance.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Windows · Android 16+ · iOS",
            title: "OS-Level Browser Alerts",
            detail: "Pre-warmed Service Worker push alerts across Windows, all Android 13–16+ browsers, and iOS PWAs.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Instant Warnings",
            title: "Sync & Spend Limit Alerts",
            detail: "Get alerted the moment a bot updates, a webhook fires, or a paid model reaches its budget cap.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.dashboard.captions} />
    </div>
  );
};
