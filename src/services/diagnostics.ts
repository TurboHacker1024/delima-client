export type DiagnosticName =
  | "app-startup"
  | "cached-shell"
  | "initial-sync"
  | "conversation-switch"
  | "timeline-render"
  | "listener-count"
  | "duplicate-event"
  | "notification-decision"
  | "read-receipt-decision"
  | "room-list-render"
  | "indexeddb-failure"
  | "recovery-total"
  | "recovery-readiness"
  | "recovery-readiness-initial"
  | "recovery-readiness-refresh"
  | "recovery-readiness-wait"
  | "recovery-readiness-poll"
  | "recovery-identity"
  | "recovery-backup"
  | "recovery-assessment"
  | "recovery-derivation";

export interface DiagnosticEvent {
  name: DiagnosticName;
  durationMs?: number;
  count?: number;
  outcome?: "success" | "failure" | "suppressed";
  reason?: string;
}

const RECOVERY_TIMINGS = "delima-dev-recovery-timings";
const RECOVERY_NAMES = new Set<DiagnosticName>([
  "recovery-total", "recovery-readiness", "recovery-readiness-initial",
  "recovery-readiness-refresh", "recovery-readiness-wait", "recovery-readiness-poll", "recovery-identity",
  "recovery-backup", "recovery-assessment", "recovery-derivation",
]);

const FORBIDDEN_KEYS = /body|content|password|token|secret|key|credential/i;

export class DevelopmentDiagnostics {
  public constructor(private readonly enabled: boolean) {}

  public mark(name: DiagnosticName): () => void {
    const startedAt = performance.now();
    return () => this.record({ name, durationMs: performance.now() - startedAt });
  }

  public clearRecoveryTimings(): void {
    if (!this.enabled) return;
    try { sessionStorage.removeItem(RECOVERY_TIMINGS); } catch { /* Storage may be unavailable. */ }
  }

  public record(event: DiagnosticEvent): void {
    if (!this.enabled) return;
    if (RECOVERY_NAMES.has(event.name) && typeof event.durationMs === "number" &&
        Number.isFinite(event.durationMs) && event.durationMs >= 0) {
      try {
        const prior = JSON.parse(sessionStorage.getItem(RECOVERY_TIMINGS) ?? "[]");
        const entries = Array.isArray(prior) ? prior.slice(-31) : [];
        entries.push({ name: event.name, durationMs: Math.round(event.durationMs) });
        sessionStorage.setItem(RECOVERY_TIMINGS, JSON.stringify(entries));
      } catch { /* Diagnostics must not affect recovery. */ }
    }
    const safeEvent = Object.fromEntries(
      Object.entries(event).filter(([key]) => !FORBIDDEN_KEYS.test(key)),
    );
    console.debug("[Delima diagnostics]", safeEvent);
  }
}

export const diagnostics = new DevelopmentDiagnostics(
  process.env.NODE_ENV === "development",
);
