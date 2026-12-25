import {
  isDesktop,
  isDesktopNotificationGranted,
  requestDesktopNotificationPermission,
  sendDesktopNotification,
} from "../platform/desktop";

export type NotificationPermissionState =
  | "unsupported"
  | "default"
  | "denied"
  | "granted";

export interface NotificationCandidate {
  eventId: string;
  conversationId: string;
  senderId: string;
  currentUserId: string;
  conversationName: string;
  preview: string;
  muted: boolean;
  visibleAndActive: boolean;
}

export interface NotificationDecision {
  shouldNotify: boolean;
  reason:
    | "allowed"
    | "unsupported"
    | "permission-not-granted"
    | "own-message"
    | "muted"
    | "actively-reading"
    | "duplicate"
    | "delivery-failed";
}

export interface NotificationServiceOptions {
  onOpen: (conversationId: string, eventId: string) => void;
  isDevelopment?: boolean;
}

export type BackgroundDeliveryState = "ready" | "unconfigured" | "unsupported";

interface NotificationTarget {
  conversationId: string;
  eventId: string;
}

/**
 * Browser notification adapter. Permission prompting remains an explicit UI
 * action, and unread calculations deliberately live elsewhere.
 */
export class BrowserNotificationService {
  private readonly delivered = new Set<string>();
  private readonly visibleBySender = new Map<string, Set<Notification>>();
  private readonly onOpen: NotificationServiceOptions["onOpen"];
  private readonly isDevelopment: boolean;
  private backgroundDelivery: BackgroundDeliveryState = "unsupported";
  private serviceWorkerBound = false;
  private desktopPermission: NotificationPermissionState | undefined;

  public constructor(options: NotificationServiceOptions) {
    this.onOpen = options.onOpen;
    this.isDevelopment = options.isDevelopment ?? false;
  }

  public permission(): NotificationPermissionState {
    if (isDesktop()) {
      return this.desktopPermission ?? "default";
    }
    if (typeof Notification === "undefined") return "unsupported";
    return Notification.permission;
  }

  public async refreshPermission(): Promise<void> {
    if (isDesktop()) {
      this.desktopPermission = await isDesktopNotificationGranted() ? "granted" : "default";
    }
  }

  public async requestPermission(): Promise<NotificationPermissionState> {
    if (isDesktop()) {
      const granted = await isDesktopNotificationGranted();
      if (granted) {
        this.desktopPermission = "granted";
        return "granted";
      }
      const next = await requestDesktopNotificationPermission();
      this.desktopPermission = next;
      return next;
    }
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission !== "default") return Notification.permission;

    try {
      return await Notification.requestPermission();
    } catch {
      return "denied";
    }
  }

  /**
   * Install the receiver and click hand-off for standards-based web push. A
   * Matrix pusher/web-push gateway still has to be configured by the Delima
   * deployment before it can deliver a payload after this page is closed.
   */
  public async prepareBackgroundDelivery(): Promise<BackgroundDeliveryState> {
    if (isDesktop() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      this.backgroundDelivery = "unsupported";
      return this.backgroundDelivery;
    }
    try {
      await navigator.serviceWorker.register("/delima-notifications-sw.js", { scope: "/" });
      if (!this.serviceWorkerBound) {
        navigator.serviceWorker.addEventListener("message", (event: MessageEvent<unknown>) => {
          const target = notificationTarget(event.data);
          if (target) this.onOpen(target.conversationId, target.eventId);
        });
        this.serviceWorkerBound = true;
      }
      // The static client can receive a standards-compliant push, but cannot
      // register a Matrix pusher or VAPID subscription without deployment-side
      // credentials. Keep that distinction explicit in the settings UI.
      this.backgroundDelivery = "unconfigured";
    } catch {
      this.backgroundDelivery = "unsupported";
    }
    return this.backgroundDelivery;
  }

  public backgroundDeliveryState(): BackgroundDeliveryState {
    return this.backgroundDelivery;
  }

  public takeLaunchTarget(): NotificationTarget | undefined {
    if (typeof window === "undefined") return undefined;
    const url = new URL(window.location.href);
    const conversationId = url.searchParams.get("delima_room");
    const eventId = url.searchParams.get("delima_event");
    if (!conversationId || !eventId) return undefined;
    url.searchParams.delete("delima_room");
    url.searchParams.delete("delima_event");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    return { conversationId, eventId };
  }

  public decide(candidate: NotificationCandidate): NotificationDecision {
    let reason: NotificationDecision["reason"] = "allowed";

    if (this.permission() === "unsupported") reason = "unsupported";
    else if (this.permission() !== "granted") reason = "permission-not-granted";
    else if (candidate.senderId === candidate.currentUserId) reason = "own-message";
    else if (candidate.muted) reason = "muted";
    else if (candidate.visibleAndActive) reason = "actively-reading";
    else if (this.delivered.has(candidate.eventId)) reason = "duplicate";

    const decision = { shouldNotify: reason === "allowed", reason } as const;
    this.logDecision(candidate.eventId, reason);
    return decision;
  }

  public show(candidate: NotificationCandidate): NotificationDecision {
    const decision = this.decide(candidate);
    if (!decision.shouldNotify) {
      return decision;
    }

    if (isDesktop()) {
      this.delivered.add(candidate.eventId);
      void sendDesktopNotification(candidate.conversationName, candidate.preview).catch(() => {
        this.delivered.delete(candidate.eventId);
      });
      return decision;
    }

    if (typeof Notification === "undefined") {
      return decision;
    }

    let notification: Notification;
    try {
      notification = new Notification(candidate.conversationName, {
        body: candidate.preview,
        tag: `delima:${candidate.eventId}`,
      });
    } catch {
      return { shouldNotify: false, reason: "delivery-failed" };
    }
    this.delivered.add(candidate.eventId);
    const senderNotifications =
      this.visibleBySender.get(candidate.senderId) ?? new Set<Notification>();
    senderNotifications.add(notification);
    this.visibleBySender.set(candidate.senderId, senderNotifications);
    const forget = (): void => {
      senderNotifications.delete(notification);
      if (senderNotifications.size === 0) {
        this.visibleBySender.delete(candidate.senderId);
      }
    };
    notification.onclose = forget;
    notification.onclick = () => {
      window.focus();
      this.onOpen(candidate.conversationId, candidate.eventId);
      forget();
      notification.close();
    };
    return decision;
  }

  public hideSenders(senderIds: readonly string[]): void {
    for (const senderId of senderIds) {
      const notifications = this.visibleBySender.get(senderId);
      notifications?.forEach((notification) => notification.close());
      this.visibleBySender.delete(senderId);
    }
  }

  public clearSession(): void {
    this.delivered.clear();
    for (const notifications of this.visibleBySender.values()) {
      notifications.forEach((notification) => notification.close());
    }
    this.visibleBySender.clear();
  }

  private logDecision(eventId: string, reason: NotificationDecision["reason"]): void {
    if (!this.isDevelopment) return;
    // Event IDs are opaque and message contents are never included.
    console.debug("[Delima notifications]", { eventId, reason });
  }
}

function notificationTarget(value: unknown): NotificationTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (record.type !== "delima:notification-open") return undefined;
  return typeof record.conversationId === "string" && typeof record.eventId === "string"
    ? { conversationId: record.conversationId, eventId: record.eventId }
    : undefined;
}
