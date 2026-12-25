import { describe, expect, it } from "vitest";
import { supportsPresenceIndicator } from "@/src/domain/presence";

describe("presence indicator server policy", () => {
  it.each(["@alice:matrix.org", "@ALICE:MATRIX.ORG", "@bob:matrix.org:8448"])("hides indicators for %s", (id) => {
    expect(supportsPresenceIndicator(id)).toBe(false);
  });
  it.each(["@alice:example.org", "@matrix.org:example.org", "@alice:matrix.org.example", "@alice:notmatrix.org"])("preserves indicators for %s", (id) => {
    expect(supportsPresenceIndicator(id)).toBe(true);
  });
});
