import DOMPurify from "dompurify";
import { stripMatrixFormattedReplyFallback } from "@/src/domain/relations";
import type { MessageSegment } from "@/src/ui/types";

const ALLOWED_TAGS = ["a", "b", "blockquote", "br", "code", "del", "em", "i", "p", "pre", "s", "strong"];

function safeWebLink(value: string): string | undefined {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value, window.location.origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function appendText(
  segments: MessageSegment[],
  type: Exclude<MessageSegment["type"], "link">,
  text: string,
): void {
  if (!text) return;
  const previous = segments.at(-1);
  if (previous?.type === type) {
    segments[segments.length - 1] = { ...previous, text: previous.text + text };
  } else {
    segments.push({ type, text });
  }
}

/** Convert Matrix formatted bodies into a small, inert presentation model. */
export function formattedBodyToSegments(
  formattedBody: string | undefined,
  plainBody: string,
): MessageSegment[] {
  if (!formattedBody || typeof window === "undefined") {
    return [{ type: "text", text: plainBody }];
  }

  const authoredBody = stripMatrixFormattedReplyFallback(formattedBody);
  const fragment = DOMPurify.sanitize(authoredBody ?? "", {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href"],
    RETURN_DOM_FRAGMENT: true,
  });
  const segments: MessageSegment[] = [];

  const visit = (
    node: Node,
    inherited: Exclude<MessageSegment["type"], "link"> = "text",
  ): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      appendText(segments, inherited, node.textContent ?? "");
      return;
    }
    if (!(node instanceof HTMLElement)) {
      node.childNodes.forEach((child) => visit(child, inherited));
      return;
    }

    const tag = node.tagName.toLowerCase();
    if (tag === "br") {
      appendText(segments, inherited, "\n");
      return;
    }
    if (tag === "a") {
      const href = safeWebLink(node.getAttribute("href") ?? "");
      const text = node.textContent ?? "";
      if (href && text) segments.push({ type: "link", text, href });
      else appendText(segments, inherited, text);
      return;
    }

    const nextType =
      tag === "strong" || tag === "b"
        ? "strong"
        : tag === "em" || tag === "i"
          ? "emphasis"
          : tag === "code" || tag === "pre"
            ? "code"
            : tag === "del" || tag === "s" ? "strike" : tag === "blockquote" ? "quote" : inherited;
    node.childNodes.forEach((child) => visit(child, nextType));
    if ((tag === "p" || tag === "blockquote" || tag === "pre") && node.nextSibling) appendText(segments, "text", "\n");
  };

  fragment?.childNodes.forEach((node) => visit(node));
  return segments.length > 0 ? segments : [{ type: "text", text: plainBody }];
}
