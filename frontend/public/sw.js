/* RelayNest Notification Service Worker — Windows, macOS, Android (all OEMs & Android 13-16+), and iOS PWA notifications. Never intercepts fetches. */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function buildNotificationOptions(payload) {
  const url = payload && typeof payload.url === "string" && payload.url.startsWith("/") ? payload.url : "/dashboard";
  const critical = Boolean(payload && payload.critical);
  return {
    body: (payload && payload.body) || "",
    icon: "/android-chrome-192x192.png",
    badge: "/favicon-32x32.png",
    tag: (payload && payload.tag) || `rn-${Date.now()}`,
    renotify: true,
    silent: false,
    requireInteraction: critical,
    timestamp: Date.now(),
    vibrate: critical ? [220, 90, 220, 90, 220] : [160, 70, 160],
    data: { url },
    actions: [{ action: "open", title: "Open RelayNest" }],
  };
}

async function safeShowNotification(title, payload) {
  const opts = buildNotificationOptions(payload);
  try {
    await self.registration.showNotification(title, opts);
  } catch {
    // Some Android OEM browsers / older Firefox versions reject `actions` or `vibrate`; retry with core fields.
    await self.registration.showNotification(title, {
      body: opts.body,
      icon: opts.icon,
      badge: opts.badge,
      tag: opts.tag,
      data: opts.data,
    });
  }
}

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || msg.type !== "RN_SHOW_NOTIFICATION") return;
  event.waitUntil(safeShowNotification(msg.title || "RelayNest", msg.payload || {}));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "dismiss") return;
  const rawUrl = (event.notification.data && event.notification.data.url) || "/dashboard";
  const targetUrl = typeof rawUrl === "string" && rawUrl.startsWith("/") ? rawUrl : "/dashboard";
  const fullUrl = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if ("focus" in client && client.url.startsWith(self.location.origin)) {
          await client.focus().catch(() => {});
          if ("navigate" in client) {
            await client.navigate(fullUrl).catch(() => {});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(fullUrl);
      }
    }),
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "RelayNest", body: "You have a new notification.", url: "/dashboard", critical: false };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(safeShowNotification(payload.title || "RelayNest", payload));
});
