import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BrowserNotificationService,
  type NotificationCandidate,
} from "@/src/services/notification-service";

const baseCandidate: NotificationCandidate = {
  eventId: "$event-1",
  conversationId: "!room:example.com",
  senderId: "@alex:example.com",
  currentUserId: "@sam:example.com",
  conversationName: "Design crew",
  preview: "A safe preview",
  muted: false,
  visibleAndActive: false,
};

describe("BrowserNotificationService", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("suppresses notifications when permission has not been granted", () => {
    vi.stubGlobal("Notification", { permission: "default" });
    const service = new BrowserNotificationService({ onOpen: vi.fn() });

    expect(service.decide(baseCandidate)).toEqual({
      shouldNotify: false,
      reason: "permission-not-granted",
    });
  });

  it.each([
    ["own-message", { senderId: "@sam:example.com" }],
    ["muted", { muted: true }],
    ["actively-reading", { visibleAndActive: true }],
  ] as const)("suppresses %s candidates", (reason, override) => {
    vi.stubGlobal("Notification", { permission: "granted" });
    const service = new BrowserNotificationService({ onOpen: vi.fn() });

    expect(service.decide({ ...baseCandidate, ...override }).reason).toBe(reason);
  });

  it("never requests permission again after a denial", async () => {
    const requestPermission = vi.fn();
    vi.stubGlobal("Notification", {
      permission: "denied",
      requestPermission,
    });
    const service = new BrowserNotificationService({ onOpen: vi.fn() });

    await expect(service.requestPermission()).resolves.toBe("denied");
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("does not crash or mark an event delivered when the browser rejects a notification", () => {
    class FailingNotification {
      static permission = "granted";
      constructor() { throw new Error("notifications unavailable"); }
    }
    vi.stubGlobal("Notification", FailingNotification);
    const service = new BrowserNotificationService({ onOpen: vi.fn() });
    expect(service.show(baseCandidate)).toEqual({ shouldNotify: false, reason: "delivery-failed" });
    expect(service.decide(baseCandidate).reason).toBe("allowed");
  });

  it("closes visible notifications from a newly blocked sender", () => {
    const closed: string[] = [];
    class TestNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(readonly title: string) {}

      close(): void {
        closed.push(this.title);
        this.onclose?.();
      }
    }
    vi.stubGlobal(
      "Notification",
      TestNotification as unknown as typeof Notification,
    );
    const service = new BrowserNotificationService({ onOpen: vi.fn() });
    service.show(baseCandidate);
    service.show({
      ...baseCandidate,
      eventId: "$event-2",
      senderId: "@other:example.com",
      conversationName: "Other chat",
    });

    service.hideSenders([baseCandidate.senderId]);

    expect(closed).toEqual([baseCandidate.conversationName]);
  });

  it("installs the background receiver and forwards its exact message target", async () => {
    const register = vi.fn(async () => ({}));
    let onMessage: ((event: MessageEvent<unknown>) => void) | undefined;
    vi.stubGlobal("navigator", {
      serviceWorker: {
        register,
        addEventListener: (type: string, listener: (event: MessageEvent<unknown>) => void) => {
          if (type === "message") onMessage = listener;
        },
      },
    });
    const onOpen = vi.fn();
    const service = new BrowserNotificationService({ onOpen });

    await expect(service.prepareBackgroundDelivery()).resolves.toBe("unconfigured");
    expect(register).toHaveBeenCalledWith("/delima-notifications-sw.js", { scope: "/" });
    onMessage?.({ data: {
      type: "delima:notification-open",
      conversationId: "!room:example.com",
      eventId: "$event-1",
    } } as MessageEvent<unknown>);

    expect(onOpen).toHaveBeenCalledWith("!room:example.com", "$event-1");
  });
});
