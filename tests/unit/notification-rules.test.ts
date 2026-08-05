import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  decideAdvancedNotification,
  isWithinQuietHours,
  normalizeNotificationPreferences,
  withRoomNotificationMode,
} from "@/src/domain/notification-rules";

describe("notification preferences", () => {
  it("normalizes damaged persisted values without disabling notifications", () => {
    expect(
      normalizeNotificationPreferences({
        mode: "everything",
        quietHours: { enabled: true, startMinutes: -40, endMinutes: 2_000 },
        roomModes: { "!safe:example.org": "mentions", "!bad": "never" },
      }),
    ).toEqual({
      mode: "all",
      quietHours: { enabled: true, startMinutes: 0, endMinutes: 1_439 },
      roomModes: { "!safe:example.org": "mentions" },
    });
  });

  it("handles quiet hours that cross midnight", () => {
    const quietHours = { enabled: true, startMinutes: 22 * 60, endMinutes: 8 * 60 };
    expect(isWithinQuietHours(quietHours, new Date(2026, 0, 1, 23, 0))).toBe(true);
    expect(isWithinQuietHours(quietHours, new Date(2026, 0, 2, 7, 59))).toBe(true);
    expect(isWithinQuietHours(quietHours, new Date(2026, 0, 2, 12, 0))).toBe(false);
  });

  it("applies room overrides and mentions-only decisions", () => {
    const preferences = withRoomNotificationMode(
      DEFAULT_NOTIFICATION_PREFERENCES,
      "!room:example.org",
      "mentions",
    );
    expect(
      decideAdvancedNotification({
        preferences,
        roomId: "!room:example.org",
        isHighlight: false,
        isRoomMuted: false,
        activelyReading: false,
      }),
    ).toMatchObject({ notify: false, reason: "mentions-only" });
    expect(
      decideAdvancedNotification({
        preferences,
        roomId: "!room:example.org",
        isHighlight: true,
        isRoomMuted: false,
        activelyReading: false,
      }),
    ).toMatchObject({ notify: true, reason: "allowed" });
  });

  it("suppresses muted and actively read rooms before delivery", () => {
    expect(
      decideAdvancedNotification({
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
        roomId: "!room:example.org",
        isHighlight: true,
        isRoomMuted: true,
        activelyReading: false,
      }).reason,
    ).toBe("room-muted");
    expect(
      decideAdvancedNotification({
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
        roomId: "!room:example.org",
        isHighlight: true,
        isRoomMuted: false,
        activelyReading: true,
      }).reason,
    ).toBe("actively-reading");
  });
});
