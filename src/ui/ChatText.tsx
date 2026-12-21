import { Fragment, type ReactNode } from "react";
import { isSafeLink } from "./format";

const urlPattern = /(?<![\p{L}\p{N}_@/:.\-])(?:https?:\/\/|www\.)[^\s<>"'“”‘’`\\]+/giu;
const balancedDelimiters = new Map([["(", ")"], ["[", "]"], ["{", "}"]]);

function trimLinkEnd(candidate: string): string {
  const balance = new Map<string, number>();
  for (const character of candidate) {
    const closing = balancedDelimiters.get(character);
    if (closing) balance.set(closing, (balance.get(closing) ?? 0) + 1);
    else if (character === ")" || character === "]" || character === "}") {
      balance.set(character, (balance.get(character) ?? 0) - 1);
    }
  }
  let end = candidate.length;
  while (end > 0) {
    const character = candidate[end - 1];
    if (/[.,!?;:]/u.test(character)) {
      end--;
    } else if ((balance.get(character) ?? 0) < 0) {
      balance.set(character, (balance.get(character) ?? 0) + 1);
      end--;
    } else {
      break;
    }
  }
  return candidate.slice(0, end);
}

export function ChatLink({ href, children }: { href: string; children: string }) {
  return isSafeLink(href)
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <>{children}</>;
}

/** Linkify only visible text. Formatting and stored message bodies stay untouched. */
export function ChatText({ value }: { value: string }) {
  let cursor = 0;
  const links: ReactNode[] = [];
  for (const match of value.matchAll(urlPattern)) {
    const label = trimLinkEnd(match[0]);
    const href = /^www\./iu.test(label) ? `https://${label}` : label;
    if (!isSafeLink(href)) continue;
    const prefix = value.slice(cursor, match.index);
    cursor = match.index + label.length;
    links.push(<Fragment key={match.index}>{prefix}<ChatLink href={href}>{label}</ChatLink></Fragment>);
  }
  return <>{links}{value.slice(cursor)}</>;
}
