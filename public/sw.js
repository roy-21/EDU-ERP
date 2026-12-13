// Shows messages from the school when no page is open. It keeps nothing and does not touch other requests.
self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* a message without words still shows that something came */ }
  event.waitUntil(self.registration.showNotification(message.title || "New message", { body: message.body || "", data: { url: message.url || "/" } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((pages) => {
    const open = pages.find((page) => new URL(page.url).pathname === url.pathname);
    return open ? open.focus() : self.clients.openWindow(url.href);
  }));
});
