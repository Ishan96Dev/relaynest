"use client";

const ENABLED_KEY = "rn:browser-notifications";
const SEEN_KEY = "rn:browser-notified-ids";
const MAX_SEEN = 120;

export type BrowserNotifyStatus =
  | "granted"
  | "denied"
  | "default"
  | "ios-install-required"
  | "android-webview"
  | "insecure-context"
  | "unsupported";

export interface NotificationEnvironment {
  platform: "android" | "ios" | "windows" | "macos" | "other";
  androidMajorVersion: number | null;
  isAndroidWebView: boolean;
  isStandalone: boolean;
  isSecureContext: boolean;
}

interface NavigatorUADataLike {
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string; platformVersion?: string }>;
}

/** Detects Android across Chrome, Edge, Samsung Internet, Firefox, Brave, Opera, and OEM browsers. */
export function isAndroidDevice(uaOverride?: string): boolean {
  const ua = uaOverride ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (/Android/i.test(ua)) return true;
  if (typeof navigator !== "undefined") {
    const uaData = (navigator as Navigator & { userAgentData?: NavigatorUADataLike }).userAgentData;
    if (uaData?.platform && /android/i.test(uaData.platform)) return true;
  }
  return false;
}

/**
 * Detects restricted Android in-app WebViews (Telegram, Instagram, Facebook, WhatsApp, Android `; wv)`),
 * which suppress web Notification prompts — users should open RelayNest in Chrome, Samsung Internet, Edge, or Firefox.
 */
export function isAndroidWebView(uaOverride?: string): boolean {
  const ua = uaOverride ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (!isAndroidDevice(ua)) return false;
  return (
    /; wv\)/i.test(ua) ||
    /\bVersion\/[\d.]+\s+Chrome\/[\d.]+\s+Mobile\b/i.test(ua) ||
    /\b(FBAN|FBAV|Instagram|Line\/|MicroMessenger|Telegram|WhatsApp|Snapchat)\b/i.test(ua)
  );
}

/**
 * Extracts the real Android major OS version (including Android 13, 14, 15, 16+).
 * Chrome on Android 10–16+ freezes UA to "Android 10; K", so Client Hints `platformVersion` takes precedence when present.
 */
export function parseAndroidMajorVersion(ua: string, clientHintPlatformVersion?: string | null): number | null {
  if (clientHintPlatformVersion) {
    const hintMajor = Number.parseInt(String(clientHintPlatformVersion).split(".")[0] || "", 10);
    if (Number.isFinite(hintMajor) && hintMajor >= 5) return hintMajor;
  }
  const m = ua.match(/Android\s+(\d+)/i);
  if (m) {
    const v = Number.parseInt(m[1] || "", 10);
    if (Number.isFinite(v)) return v;
  }
  return null;
}

export function isIosDevice(uaOverride?: string): boolean {
  if (uaOverride) return /iPad|iPhone|iPod/i.test(uaOverride);
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function detectNotificationEnvironment(): NotificationEnvironment {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      platform: "other",
      androidMajorVersion: null,
      isAndroidWebView: false,
      isStandalone: false,
      isSecureContext: true,
    };
  }
  const ua = navigator.userAgent || "";
  const android = isAndroidDevice(ua);
  const ios = !android && isIosDevice(ua);
  const platform: NotificationEnvironment["platform"] = android
    ? "android"
    : ios
      ? "ios"
      : /Windows/i.test(ua)
        ? "windows"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "macos"
          : "other";

  return {
    platform,
    androidMajorVersion: android ? parseAndroidMajorVersion(ua) : null,
    isAndroidWebView: android && isAndroidWebView(ua),
    isStandalone: isStandalonePwa(),
    isSecureContext: window.isSecureContext !== false,
  };
}

/**
 * Resolves exact Android OS version (including Android 14, 15, 16+) using Chromium User-Agent Client Hints
 * when available, avoiding the frozen "Android 10; K" UA string on modern Android devices.
 */
export async function detectNotificationEnvironmentAsync(): Promise<NotificationEnvironment> {
  const base = detectNotificationEnvironment();
  if (base.platform !== "android" || typeof navigator === "undefined") return base;
  try {
    const uaData = (navigator as Navigator & { userAgentData?: NavigatorUADataLike }).userAgentData;
    if (uaData?.getHighEntropyValues) {
      const hints = await uaData.getHighEntropyValues(["platform", "platformVersion"]);
      const realVer = parseAndroidMajorVersion(navigator.userAgent || "", hints.platformVersion);
      if (realVer !== null) {
        return { ...base, androidMajorVersion: realVer };
      }
    }
  } catch {
    // Non-Chromium Android browsers (Firefox / older Samsung Internet) fall back to UA parsing cleanly.
  }
  return base;
}

export function getBrowserNotificationStatus(): BrowserNotifyStatus {
  if (typeof window === "undefined") return "unsupported";
  if (window.isSecureContext === false && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
    return "insecure-context";
  }
  if (isAndroidWebView()) {
    return "android-webview";
  }
  if (isIosDevice() && !isStandalonePwa() && !("Notification" in window)) {
    return "ios-install-required";
  }
  if (!("Notification" in window)) return "unsupported";
  if (isIosDevice() && !isStandalonePwa() && Notification.permission === "default") {
    return "ios-install-required";
  }
  return Notification.permission;
}

export function isBrowserNotifyEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(ENABLED_KEY) === "1" && "Notification" in window && Notification.permission === "granted";
  } catch {
    return false;
  }
}

export function setBrowserNotifyEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
    window.dispatchEvent(new CustomEvent("rn:browser-notify-changed", { detail: { enabled } }));
  } catch {
    // Ignore private browsing storage restrictions
  }
}

let swPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function waitForWorkerActivation(worker: ServiceWorker, timeoutMs = 4500): Promise<void> {
  if (worker.state === "activated") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    const onChange = () => {
      if (worker.state === "activated" || worker.state === "redundant") {
        clearTimeout(timer);
        worker.removeEventListener("statechange", onChange);
        resolve();
      }
    };
    worker.addEventListener("statechange", onChange);
  });
}

/**
 * Registers `/sw.js` and guarantees an ACTIVE ServiceWorkerRegistration.
 * Critical on Android (all devices & Android 13–16+), where `new Notification()` throws Illegal constructor
 * and `reg.showNotification()` requires `reg.active` to be activated before calling.
 */
export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  if (!swPromise) {
    swPromise = (async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        if (!reg.active) {
          const pending = reg.installing || reg.waiting;
          if (pending) {
            await waitForWorkerActivation(pending, 4500);
          }
        }
        if (reg.active) return reg;
        // Final check via navigator.serviceWorker.ready (with safety timeout so it never hangs)
        const ready = await Promise.race<ServiceWorkerRegistration | null>([
          navigator.serviceWorker.ready,
          new Promise<null>((r) => setTimeout(() => r(null), 3500)),
        ]);
        return ready ?? reg;
      } catch {
        swPromise = null;
        return null;
      }
    })();
  }
  return swPromise;
}

/** Calls Notification.requestPermission() safely across modern Promise browsers and legacy Android OEM callbacks. */
function requestPermissionCompat(): Promise<NotificationPermission> {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = Notification.requestPermission((cbPerm) => resolve(cbPerm));
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export async function requestBrowserNotificationPermission(): Promise<{
  ok: boolean;
  status: BrowserNotifyStatus;
  message: string;
}> {
  const current = getBrowserNotificationStatus();
  const env = detectNotificationEnvironment();

  if (current === "insecure-context") {
    return {
      ok: false,
      status: current,
      message: "Browser notifications require an HTTPS connection. Open RelayNest over https:// to enable alerts.",
    };
  }
  if (current === "android-webview") {
    return {
      ok: false,
      status: current,
      message: "In-app Android browsers block push alerts. Open RelayNest in Chrome, Samsung Internet, Edge, or Firefox on Android.",
    };
  }
  if (current === "ios-install-required") {
    return {
      ok: false,
      status: current,
      message: "On iPhone/iPad Safari, tap Share -> Add to Home Screen, then open RelayNest from your Home Screen to enable iOS notifications.",
    };
  }
  if (current === "unsupported") {
    return {
      ok: false,
      status: current,
      message: "This browser does not support system notifications.",
    };
  }
  if (current === "denied") {
    return {
      ok: false,
      status: current,
      message:
        env.platform === "android"
          ? "Notifications are blocked on Android. Tap the tune/lock icon in Chrome -> Permissions -> Notifications -> Allow, and verify Android Settings -> Apps -> Browser -> Notifications is ON."
          : "Notifications are blocked in your browser settings. Click the lock/tune icon in the address bar and allow Notifications for RelayNest.",
    };
  }

  // IMPORTANT for Android 13-16+: call requestPermission() immediately inside the user click gesture
  // BEFORE awaiting service worker registration so user activation never expires.
  let perm: NotificationPermission = Notification.permission;
  if (perm === "default") {
    try {
      perm = await requestPermissionCompat();
    } catch {
      return { ok: false, status: "unsupported", message: "Could not request browser notification permission." };
    }
  }

  if (perm !== "granted") {
    setBrowserNotifyEnabled(false);
    return {
      ok: false,
      status: perm,
      message:
        perm === "denied"
          ? env.platform === "android"
            ? "Permission denied. On Android 13–16+, ensure both site Notifications and Android App Notifications for your browser are allowed."
            : "Permission denied. You can re-enable it anytime in your browser site settings."
          : "Permission prompt dismissed.",
    };
  }

  setBrowserNotifyEnabled(true);
  const reg = await registerNotificationServiceWorker();
  if (env.platform === "android" && !reg) {
    return {
      ok: true,
      status: "granted",
      message: "Permission granted! Refresh once if Android service worker is still initializing.",
    };
  }
  return {
    ok: true,
    status: "granted",
    message:
      env.platform === "android"
        ? "Android system notifications enabled for this device!"
        : "Browser notifications enabled for this device!",
  };
}

export interface BrowserAlertPayload {
  id?: string;
  title: string;
  body?: string | null;
  url?: string | null;
  tag?: string;
  /** Marks critical alerts (e.g. Paid Spend Limit Reached, Execution Failed) with stronger vibration & interaction persistence. */
  critical?: boolean;
}

type ExtendedNotificationOptions = NotificationOptions & {
  vibrate?: number[];
  renotify?: boolean;
  timestamp?: number;
  actions?: Array<{ action: string; title: string }>;
};

/**
 * Displays a native OS notification on Windows, macOS, ALL Android devices (including Android 13–16+ Chrome, Edge,
 * Samsung Internet, Firefox, Brave & installed WebAPKs), and iOS Home Screen PWAs.
 */
export async function showBrowserNotification(payload: BrowserAlertPayload): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") {
    return false;
  }
  const url = payload.url && payload.url.startsWith("/") ? payload.url : "/dashboard";
  const tag = payload.tag ?? payload.id ?? `rn-${Date.now()}`;
  const critical = Boolean(payload.critical);

  const swOptions: ExtendedNotificationOptions = {
    body: payload.body ?? undefined,
    icon: "/android-chrome-192x192.png",
    badge: "/favicon-32x32.png",
    tag,
    renotify: true,
    silent: false,
    requireInteraction: critical,
    timestamp: Date.now(),
    vibrate: critical ? [220, 90, 220, 90, 220] : [160, 70, 160],
    data: { url },
    actions: [{ action: "open", title: "Open RelayNest" }],
  };

  // 1. Always use Active ServiceWorkerRegistration.showNotification() first (mandatory on all Android browsers & iOS PWAs).
  try {
    const reg = await registerNotificationServiceWorker();
    if (reg && "showNotification" in reg) {
      try {
        await reg.showNotification(payload.title, swOptions);
        return true;
      } catch {
        // Fallback without `actions`/`vibrate` for Android OEM browsers or Firefox variants with narrower option support.
        await reg.showNotification(payload.title, {
          body: swOptions.body,
          icon: swOptions.icon,
          badge: swOptions.badge,
          tag: swOptions.tag,
          data: swOptions.data,
        });
        return true;
      }
    }
  } catch {
    // If SW isn't active yet on desktop, fall through below. On Android, `new Notification()` is disallowed.
  }

  if (isAndroidDevice()) {
    return false;
  }

  // 2. Desktop fallback (Windows/macOS/Linux browsers without an active SW).
  try {
    const n = new Notification(payload.title, {
      body: swOptions.body,
      icon: swOptions.icon,
      badge: swOptions.badge,
      tag: swOptions.tag,
      requireInteraction: critical,
      data: swOptions.data,
    });
    n.onclick = () => {
      window.focus();
      if (url.startsWith("/")) window.location.assign(url);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/** Tracks seen notification IDs in sessionStorage so only newly arrived unread alerts trigger OS popups. */
export function filterNewBrowserAlertIds(ids: string[], seedOnly = false): string[] {
  if (typeof window === "undefined") return [];
  let seen: string[] = [];
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    if (raw) seen = JSON.parse(raw) as string[];
  } catch {
    seen = [];
  }
  const seenSet = new Set(seen);
  const fresh = seedOnly ? [] : ids.filter((id) => !seenSet.has(id));
  const merged = [...new Set([...ids, ...seen])].slice(0, MAX_SEEN);
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage errors
  }
  return fresh;
}
