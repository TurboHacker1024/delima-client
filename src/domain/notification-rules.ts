export type NotificationMode = "all" | "mentions" | "off";

export interface QuietHours {
  readonly enabled: boolean;
  /** Minutes after local midnight, inclusive. */
  readonly startMinutes: number;
  /** Minutes after local midnight, exclusive. */
  readonly endMinutes: number;
}

export interface NotificationPreferences {
  readonly mode: NotificationMode;
  readonly quietHours: QuietHours;
  readonly roomModes: Readonly<Record<string, NotificationMode>>;
}

export type NotificationDecisionReason =
  | "allowed"
  | "disabled"
  | "room-muted"
  | "mentions-only"
  | "quiet-hours"
  | "actively-reading";

export interface AdvancedNotificationDecision {
  readonly notify: boolean;
  readonly reason: NotificationDecisionReason;
  readonly effectiveMode: NotificationMode;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  mode: "all",
  quietHours: {
    enabled: false,
    startMinutes: 22 * 60,
    endMinutes: 8 * 60,
  },
  roomModes: {},
};

function isNotificationMode(value: unknown): value is NotificationMode {
  return value === "all" || value === "mentions" || value === "off";
}

function minuteValue(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(24 * 60 - 1, Math.floor(value)));
}

/**
 * Treat persisted preferences as untrusted input. Invalid room IDs and values
 * are ignored so a damaged preference never disables alerts unexpectedly.
 */
export function normalizeNotificationPreferences(
  value: unknown,
): NotificationPreferences {
  if (!value || typeof value !== "object") {
    return structuredClone(DEFAULT_NOTIFICATION_PREFERENCES);
  }
  const input = value as {
    mode?: unknown;
    quietHours?: unknown;
    roomModes?: unknown;
  };
  const rawQuietHours =
    input.quietHours && typeof input.quietHours === "object"
      ? (input.quietHours as Record<string, unknown>)
      : {};
  const roomModes: Record<string, NotificationMode> = {};
  if (input.roomModes && typeof input.roomModes === "object") {
    for (const [roomId, mode] of Object.entries(input.roomModes)) {
      if (roomId && roomId.length <= 512 && isNotificationMode(mode)) {
        roomModes[roomId] = mode;
      }
    }
  }
  return {
    mode: isNotificationMode(input.mode)
      ? input.mode
      : DEFAULT_NOTIFICATION_PREFERENCES.mode,
    quietHours: {
      enabled: rawQuietHours.enabled === true,
      startMinutes: minuteValue(
        rawQuietHours.startMinutes,
        DEFAULT_NOTIFICATION_PREFERENCES.quietHours.startMinutes,
      ),
      endMinutes: minuteValue(
        rawQuietHours.endMinutes,
        DEFAULT_NOTIFICATION_PREFERENCES.quietHours.endMinutes,
      ),
    },
    roomModes,
  };
}

export function isWithinQuietHours(
  quietHours: QuietHours,
  now = new Date(),
): boolean {
  if (!quietHours.enabled) return false;
  const minute = now.getHours() * 60 + now.getMinutes();
  const { startMinutes, endMinutes } = quietHours;
  if (startMinutes === endMinutes) return true;
  if (startMinutes < endMinutes) {
    return minute >= startMinutes && minute < endMinutes;
  }
  return minute >= startMinutes || minute < endMinutes;
}

export function decideAdvancedNotification(options: {
  readonly preferences: NotificationPreferences;
  readonly roomId: string;
  readonly isHighlight: boolean;
  readonly isRoomMuted: boolean;
  readonly activelyReading: boolean;
  readonly now?: Date;
}): AdvancedNotificationDecision {
  const effectiveMode =
    options.preferences.roomModes[options.roomId] ?? options.preferences.mode;
  if (options.activelyReading) {
    return { notify: false, reason: "actively-reading", effectiveMode };
  }
  if (options.isRoomMuted) {
    return { notify: false, reason: "room-muted", effectiveMode };
  }
  if (effectiveMode === "off") {
    return { notify: false, reason: "disabled", effectiveMode };
  }
  if (effectiveMode === "mentions" && !options.isHighlight) {
    return { notify: false, reason: "mentions-only", effectiveMode };
  }
  if (isWithinQuietHours(options.preferences.quietHours, options.now)) {
    return { notify: false, reason: "quiet-hours", effectiveMode };
  }
  return { notify: true, reason: "allowed", effectiveMode };
}

export function withRoomNotificationMode(
  preferences: NotificationPreferences,
  roomId: string,
  mode: NotificationMode | "default",
): NotificationPreferences {
  const roomModes = { ...preferences.roomModes };
  if (mode === "default") delete roomModes[roomId];
  else roomModes[roomId] = mode;
  return { ...preferences, roomModes };
}
