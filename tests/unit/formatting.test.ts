import { describe, expect, it } from "vitest";
import { formattedBodyToSegments } from "@/src/application/formatting";

describe("formattedBodyToSegments", () => {
  it("keeps basic formatting in an inert view model", () => {
    expect(
      formattedBodyToSegments(
        "<p>Hello <strong>team</strong> and <em>friends</em>.</p>",
        "Hello team and friends.",
      ),
    ).toEqual([
      { type: "text", text: "Hello " },
      { type: "strong", text: "team" },
      { type: "text", text: " and " },
      { type: "emphasis", text: "friends" },
      { type: "text", text: "." },
    ]);
  });

  it("drops executable markup and unsafe links", () => {
    const segments = formattedBodyToSegments(
      '<script>alert(1)</script><a href="javascript:alert(1)">unsafe</a>',
      "unsafe",
    );

    expect(segments).toEqual([{ type: "text", text: "unsafe" }]);
  });

  it("allows only web links", () => {
    expect(
      formattedBodyToSegments(
        '<a href="https://example.com/path">Documentation</a>',
        "Documentation",
      ),
    ).toEqual([
      {
        type: "link",
        text: "Documentation",
        href: "https://example.com/path",
      },
    ]);
  });

  it("renders only the authored part of a Matrix rich reply", () => {
    expect(
      formattedBodyToSegments(
        '<mx-reply><blockquote><a href="https://matrix.to/#/@bob:example.test">Bob</a>: quoted</blockquote></mx-reply><p>Actual <strong>reply</strong></p>',
        "Actual reply",
      ),
    ).toEqual([
      { type: "text", text: "Actual " },
      { type: "strong", text: "reply" },
    ]);
  });

  it("sanitizes malformed reply markup without discarding its contents", () => {
    expect(
      formattedBodyToSegments(
        "<mx-reply><strong>Unclosed compatibility quote</strong>",
        "Unclosed compatibility quote",
      ),
    ).toEqual([
      { type: "strong", text: "Unclosed compatibility quote" },
    ]);
  });
});
