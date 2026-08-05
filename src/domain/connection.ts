import type { ConnectionState } from "./models";

export type ConnectionEvent =
  | { readonly type: "connect-requested"; readonly at: number }
  | { readonly type: "sync-ready"; readonly at: number }
  | {
      readonly type: "network-lost";
      readonly at: number;
      readonly nextRetryAt?: number;
    }
  | {
      readonly type: "retry-scheduled";
      readonly at: number;
      readonly nextRetryAt: number;
    }
  | {
      readonly type: "sync-failed";
      readonly at: number;
      readonly reason: "network" | "server" | "unknown";
    }
  | { readonly type: "session-invalid"; readonly at: number }
  | { readonly type: "stopped"; readonly at: number };

export function initialConnectionState(now = 0): ConnectionState {
  return { status: "idle", changedAt: now, attempt: 0 };
}

/** "connected" is reachable only after the SDK has reported a ready sync. */
export function transitionConnectionState(
  current: ConnectionState,
  event: ConnectionEvent,
): ConnectionState {
  switch (event.type) {
    case "connect-requested":
      return { status: "connecting", changedAt: event.at, attempt: 0 };
    case "sync-ready":
      if (
        current.status === "idle" ||
        current.status === "session-expired"
      ) {
        return current;
      }
      return { status: "connected", changedAt: event.at, attempt: 0 };
    case "network-lost":
      if (current.status === "session-expired" || current.status === "idle") {
        return current;
      }
      return {
        status: "offline",
        changedAt: event.at,
        attempt: current.attempt,
        nextRetryAt: event.nextRetryAt,
        reason: "network",
      };
    case "retry-scheduled":
      if (current.status === "session-expired" || current.status === "idle") {
        return current;
      }
      return {
        status: "reconnecting",
        changedAt: event.at,
        attempt: current.attempt + 1,
        nextRetryAt: event.nextRetryAt,
        reason: current.reason ?? "network",
      };
    case "sync-failed":
      if (current.status === "session-expired") return current;
      return {
        status: "sync-error",
        changedAt: event.at,
        attempt: current.attempt,
        reason: event.reason,
      };
    case "session-invalid":
      return {
        status: "session-expired",
        changedAt: event.at,
        attempt: 0,
        reason: "authentication",
      };
    case "stopped":
      return { status: "idle", changedAt: event.at, attempt: 0 };
  }
}

export interface ReconnectBackoffOptions {
  readonly baseDelayMs?: number;
  readonly maximumDelayMs?: number;
  /** Number from 0 to 1. Pass a seeded value in tests. */
  readonly jitterUnit?: number;
  readonly jitterRatio?: number;
}

export function calculateReconnectDelay(
  attempt: number,
  options: ReconnectBackoffOptions = {},
): number {
  const base = Math.max(1, options.baseDelayMs ?? 1_000);
  const maximum = Math.max(base, options.maximumDelayMs ?? 30_000);
  const exponent = Math.max(0, Math.floor(attempt));
  const bounded = Math.min(maximum, base * 2 ** exponent);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? 0.2));
  const jitterUnit = Math.min(1, Math.max(0, options.jitterUnit ?? 0.5));
  const multiplier = 1 + (jitterUnit * 2 - 1) * jitterRatio;
  return Math.min(maximum, Math.max(1, Math.round(bounded * multiplier)));
}
