import { afterEach, describe, expect, it, vi } from "vitest";
import { DevelopmentDiagnostics } from "@/src/services/diagnostics";

const key = "delima-dev-recovery-timings";

afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

describe("development recovery timings", () => {
  it("retains only recovery names and durations and can clear them", () => {
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const diagnostics = new DevelopmentDiagnostics(true);
    diagnostics.record({ name: "recovery-identity", durationMs: 42.2, reason: "private detail" });
    diagnostics.record({ name: "initial-sync", durationMs: 200 });
    diagnostics.record({ name: "recovery-total", durationMs: Number.NaN });
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual([{ name: "recovery-identity", durationMs: 42 }]);
    diagnostics.clearRecoveryTimings();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("does not retain timings when development diagnostics are disabled", () => {
    new DevelopmentDiagnostics(false).record({ name: "recovery-total", durationMs: 50 });
    expect(sessionStorage.getItem(key)).toBeNull();
  });
});
