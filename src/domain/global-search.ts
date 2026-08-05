import { normalizeSearchText } from "../lib/text";

export interface ParsedGlobalSearchQuery {
  readonly text: string;
  readonly from?: string;
  readonly conversation?: string;
  readonly since?: number;
  readonly until?: number;
  readonly hasAttachment?: boolean;
}

const FILTER_PATTERN =
  /(?:^|\s)(from|in|after|before|has):(?:"([^"]+)"|'([^']+)'|([^\s]+))/giu;

function startOfLocalDay(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return date.getTime();
}

function endOfLocalDay(value: string): number | undefined {
  const start = startOfLocalDay(value);
  if (start === undefined) return undefined;
  const startDate = new Date(start);
  const nextLocalDay = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate() + 1,
  );
  return nextLocalDay.getTime() - 1;
}

/**
 * Parses the small set of Teams-style query qualifiers Delima supports while
 * preserving unknown or invalid qualifiers as ordinary searchable text.
 */
export function parseGlobalSearchQuery(
  rawQuery: string,
): ParsedGlobalSearchQuery {
  let from: string | undefined;
  let conversation: string | undefined;
  let since: number | undefined;
  let until: number | undefined;
  let hasAttachment: boolean | undefined;
  const consumed: Array<readonly [number, number]> = [];

  for (const match of rawQuery.matchAll(FILTER_PATTERN)) {
    const full = match[0];
    const offset = match.index ?? 0;
    const leadingWhitespace = /^\s/u.test(full) ? 1 : 0;
    const key = match[1]?.toLocaleLowerCase();
    const value = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    let accepted = false;

    if (key === "from" && value) {
      from = value;
      accepted = true;
    } else if (key === "in" && value) {
      conversation = value;
      accepted = true;
    } else if (key === "after") {
      const timestamp = startOfLocalDay(value);
      if (timestamp !== undefined) {
        since = timestamp;
        accepted = true;
      }
    } else if (key === "before") {
      const timestamp = endOfLocalDay(value);
      if (timestamp !== undefined) {
        until = timestamp;
        accepted = true;
      }
    } else if (
      key === "has" &&
      ["attachment", "attachments", "file", "files"].includes(
        value.toLocaleLowerCase(),
      )
    ) {
      hasAttachment = true;
      accepted = true;
    }

    if (accepted) {
      consumed.push([
        offset + leadingWhitespace,
        offset + full.length,
      ]);
    }
  }

  let text = rawQuery;
  for (let index = consumed.length - 1; index >= 0; index -= 1) {
    const range = consumed[index];
    if (!range) continue;
    text = `${text.slice(0, range[0])} ${text.slice(range[1])}`;
  }

  return {
    text: text.replace(/\s+/gu, " ").trim(),
    ...(from ? { from } : {}),
    ...(conversation ? { conversation } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
    ...(hasAttachment !== undefined ? { hasAttachment } : {}),
  };
}

export function searchTextScore(
  value: string | undefined,
  rawQuery: string,
  maximum = 1_000,
): number {
  const normalizedValue = normalizeSearchText(value ?? "");
  const query = normalizeSearchText(rawQuery);
  if (!normalizedValue || !query) return 0;
  if (normalizedValue === query) return maximum;
  if (normalizedValue.startsWith(query)) return Math.round(maximum * 0.86);
  if (
    normalizedValue
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => word.startsWith(query))
  ) {
    return Math.round(maximum * 0.72);
  }
  if (normalizedValue.includes(query)) return Math.round(maximum * 0.56);
  return 0;
}

export function matchesSearchIdentity(
  identity: string | undefined,
  displayName: string | undefined,
  filter: string | undefined,
): boolean {
  if (!filter) return true;
  const query = normalizeSearchText(filter);
  return (
    normalizeSearchText(identity ?? "").includes(query) ||
    normalizeSearchText(displayName ?? "").includes(query)
  );
}
