import { describe, expect, it } from "vitest";
import {
  matchesSearchIdentity,
  parseGlobalSearchQuery,
  searchTextScore,
} from "@/src/domain/global-search";

describe("global search query parsing", () => {
  it("extracts Teams-style filters and preserves the searchable text", () => {
    const parsed = parseGlobalSearchQuery(
      'quarterly plan from:"Maya Chen" in:\'Operations Team\' after:2026-01-02 before:2026-07-25 has:files',
    );

    expect(parsed.text).toBe("quarterly plan");
    expect(parsed.from).toBe("Maya Chen");
    expect(parsed.conversation).toBe("Operations Team");
    expect(parsed.hasAttachment).toBe(true);
    expect(new Date(parsed.since!).getFullYear()).toBe(2026);
    expect(new Date(parsed.since!).getMonth()).toBe(0);
    expect(new Date(parsed.since!).getDate()).toBe(2);
    expect(new Date(parsed.until!).getFullYear()).toBe(2026);
    expect(new Date(parsed.until!).getMonth()).toBe(6);
    expect(new Date(parsed.until!).getDate()).toBe(25);
  });

  it("keeps invalid and unknown qualifiers searchable", () => {
    expect(
      parseGlobalSearchQuery("project after:not-a-date status:open").text,
    ).toBe("project after:not-a-date status:open");
  });

  it("uses the next local calendar day for before dates across DST", () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = "America/Indiana/Indianapolis";
    try {
      const spring = parseGlobalSearchQuery(
        "after:2026-03-08 before:2026-03-08",
      );
      const springNextDay = new Date(2026, 2, 9).getTime();
      expect(spring.until).toBe(springNextDay - 1);
      expect(spring.until! - spring.since! + 1).toBe(23 * 60 * 60 * 1_000);

      const fall = parseGlobalSearchQuery(
        "after:2026-11-01 before:2026-11-01",
      );
      const fallNextDay = new Date(2026, 10, 2).getTime();
      expect(fall.until).toBe(fallNextDay - 1);
      expect(fall.until! - fall.since! + 1).toBe(25 * 60 * 60 * 1_000);
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

describe("global search scoring", () => {
  it("orders exact, prefix, word-prefix, and substring matches", () => {
    const exact = searchTextScore("Maya", "maya");
    const prefix = searchTextScore("Maya Chen", "maya");
    const wordPrefix = searchTextScore("Chen, Maya", "may");
    const substring = searchTextScore("Team Maya archive", "aya");

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordPrefix);
    expect(wordPrefix).toBeGreaterThan(substring);
  });

  it("matches sender filters against IDs or display names", () => {
    expect(
      matchesSearchIdentity("@maya:example.org", "Maya Chen", "maya"),
    ).toBe(true);
    expect(
      matchesSearchIdentity("@maya:example.org", "Maya Chen", "example.org"),
    ).toBe(true);
    expect(
      matchesSearchIdentity("@maya:example.org", "Maya Chen", "alex"),
    ).toBe(false);
  });
});
