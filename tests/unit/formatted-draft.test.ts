import { expect, it } from "vitest";
import { renderFormattedDraft } from "@/src/domain/formatted-draft";

it("creates Matrix plain and HTML bodies without treating user HTML as markup", () => {
  const result = renderFormattedDraft("**Bold** _italic_ ~~old~~\n> <img src=x>\n`code`");
  expect(result.body).toBe("Bold italic old\n> <img src=x>\ncode");
  expect(result.html).toBe("<strong>Bold</strong> <em>italic</em> <del>old</del><br><blockquote>&lt;img src=x&gt;</blockquote><code>code</code>");
});
