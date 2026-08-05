import { beforeEach, describe, expect, it } from "vitest";
import {
  applyThemePreference,
  loadConversationPaneWidth,
  loadThemePreference,
  saveConversationPaneWidth,
  saveThemePreference,
} from "@/src/application/preferences";

describe("local preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("round-trips an explicit theme", () => {
    saveThemePreference("dark");
    expect(loadThemePreference()).toBe("dark");
    applyThemePreference("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("falls back to system for malformed values", () => {
    localStorage.setItem("delima:preference:theme", "matrix-rainbow");
    expect(loadThemePreference()).toBe("system");
  });

  it("clamps the resizable conversation pane", () => {
    expect(saveConversationPaneWidth(900)).toBe(460);
    expect(loadConversationPaneWidth()).toBe(460);
  });
});
