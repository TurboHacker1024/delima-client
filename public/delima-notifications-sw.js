/* Delima's minimal standards-based web-push receiver. It never stores message
 * history; a payload is used only to show an operating-system notification. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId : "";
  const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
  const title = typeof payload.conversationName === "string" ? payload.conversationName : "Delima";
  const body = typeof payload.preview === "string" ? payload.preview : "New activity in Delima";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag: eventId ? `delima:${eventId}` : "delima:activity",
    data: { conversationId, eventId },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const conversationId = typeof data.conversationId === "string" ? data.conversationId : "";
  const eventId = typeof data.eventId === "string" ? data.eventId : "";
  const target = new URL("/", self.location.origin);
  if (conversationId) target.searchParams.set("delima_room", conversationId);
  if (eventId) target.searchParams.set("delima_event", eventId);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      existing.postMessage({ type: "delima:notification-open", conversationId, eventId });
      return existing.focus();
    }
    return self.clients.openWindow(target.toString());
  })());
});
