"use client";

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type WebkitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export type WebkitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
};

export function getActiveFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as WebkitDocument;
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * Enters fullscreen reliably across Desktop Chrome/Edge/Firefox, Android Chrome, macOS Safari, AND iOS Safari
 * (which requires `video.webkitEnterFullscreen()` because iOS does not allow `div.requestFullscreen()`).
 * Returns `"native"` if the browser entered OS fullscreen, or `"pseudo"` if caller should toggle CSS viewport fullscreen.
 */
export async function enterSmartVideoFullscreen(
  container: HTMLElement | null,
  video: HTMLVideoElement | null,
): Promise<"native" | "pseudo"> {
  const wkVideo = video as WebkitVideoElement | null;
  const wkContainer = container as WebkitElement | null;

  // On iPhone/iPad iOS Safari, native HTML5 video fullscreen via webkitEnterFullscreen is the gold standard.
  if (isIosSafari() && wkVideo && typeof wkVideo.webkitEnterFullscreen === "function") {
    try {
      wkVideo.webkitEnterFullscreen();
      return "native";
    } catch {
      // Fall through to standard or pseudo fullscreen
    }
  }

  if (wkContainer) {
    try {
      if (typeof wkContainer.requestFullscreen === "function") {
        await wkContainer.requestFullscreen();
        return "native";
      }
      if (typeof wkContainer.webkitRequestFullscreen === "function") {
        await wkContainer.webkitRequestFullscreen();
        return "native";
      }
    } catch {
      // Fall through to video element or CSS viewport fullscreen
    }
  }

  if (wkVideo) {
    try {
      if (typeof wkVideo.requestFullscreen === "function") {
        await wkVideo.requestFullscreen();
        return "native";
      }
      if (typeof wkVideo.webkitEnterFullscreen === "function") {
        wkVideo.webkitEnterFullscreen();
        return "native";
      }
    } catch {
      // Fall through to CSS viewport fullscreen
    }
  }

  return "pseudo";
}

/** Exits native fullscreen safely across standard and webkit-prefixed browsers. */
export async function exitSmartVideoFullscreen(video?: HTMLVideoElement | null): Promise<void> {
  if (typeof document === "undefined") return;
  const doc = document as WebkitDocument;
  const wkVideo = video as WebkitVideoElement | null;
  try {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      await document.exitFullscreen();
      return;
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
      return;
    }
    if (wkVideo?.webkitDisplayingFullscreen && typeof wkVideo.webkitExitFullscreen === "function") {
      wkVideo.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit errors
  }
}
