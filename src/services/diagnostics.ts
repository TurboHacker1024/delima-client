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
  | "indexeddb-failure";

export interface DiagnosticEvent {
  name: DiagnosticName;
  durationMs?: number;
  count?: number;
  outcome?: "success" | "failure" | "suppressed";
  reason?: string;
}

const FORBIDDEN_KEYS = /body|content|password|token|secret|key|credential/i;

export class DevelopmentDiagnostics {
  public constructor(private readonly enabled: boolean) {}

  public mark(name: DiagnosticName): () => void {
    const startedAt = performance.now();
    return () => this.record({ name, durationMs: performance.now() - startedAt });
  }

  public record(event: DiagnosticEvent): void {
    if (!this.enabled) return;
    const safeEvent = Object.fromEntries(
      Object.entries(event).filter(([key]) => !FORBIDDEN_KEYS.test(key)),
    );
    console.debug("[Delima diagnostics]", safeEvent);
  }
}

export const diagnostics = new DevelopmentDiagnostics(
  process.env.NODE_ENV === "development",
);
