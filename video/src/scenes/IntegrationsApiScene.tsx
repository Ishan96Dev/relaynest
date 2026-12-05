import React from "react";
import { AnimatedSubtitles } from "../components/AnimatedSubtitles";
import { ScreenShowcaseCard } from "../components/ScreenShowcaseCard";
import { RN_COLORS } from "../components/UiPrimitives";
import { SCENE_BY_ID } from "../data/subtitles";

export const IntegrationsApiScene: React.FC = () => {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <ScreenShowcaseCard
        eyebrow="Integrations, Swagger UI &amp; Auto Releases"
        title="Connect Apps, Test APIs &amp; Ship Synced Releases"
        primaryScreen="screens/integrations.png"
        secondaryScreen="screens/api-swagger-ui.png"
        tertiaryScreen="screens/changelog.png"
        switchFrame={120}
        thirdSwitchFrame={210}
        accentShift={25}
        features={[
          {
            badge: "Signed Webhooks & Channels",
            title: "Incoming & Outbound Hooks",
            detail: "Trigger workflows with X-RelayNest-Secret or push Slack, Discord & REST events with Test Ping.",
            accent: RN_COLORS.cyan,
          },
          {
            badge: "Scoped API Keys & Swagger UI",
            title: "Test Live OpenAPI 3.1 Calls",
            detail: "Generate rnk_live_ Bearer keys and execute authenticated endpoints inside In-App Swagger UI.",
            accent: RN_COLORS.lavender,
          },
          {
            badge: "Changelog & CI/CD Releases",
            title: "Auto-Tagged GitHub Releases",
            detail: "Bumping package.json auto-tags vX.Y.Z and publishes synced GitHub Releases & What's New notes.",
            accent: RN_COLORS.ok,
          },
        ]}
      />
      <AnimatedSubtitles captions={SCENE_BY_ID.integrationsApi.captions} />
    </div>
  );
};
