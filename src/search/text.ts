import type {
  SearchDocument,
  SearchHighlight,
  SearchMatchedField,
  SearchSnippet,
} from "./types";

const MAX_INDEXED_FIELD_LENGTH = 100_000;
const MAX_UNIQUE_TOKENS = 1_024;
const MAX_TOKEN_LENGTH = 128;
const DEFAULT_SNIPPET_LENGTH = 220;

export interface NormalizedSearchFields {
  readonly normalizedBody: string;
  readonly normalizedAttachmentName: string;
  readonly normalizedUrl: string;
  readonly normalizedSenderId: string;
  readonly normalizedSenderDisplayName: string;
  readonly normalizedSenderName: string;
  readonly normalizedRoomName: string;
  readonly tokens: readonly string[];
}

export function normalizeSearchValue(value: string): string {
  return value
    .slice(0, MAX_INDEXED_FIELD_LENGTH)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("en-US")
    .replace(/\s+/gu, " ")
    .trim();
}

export function tokenizeSearchValue(value: string): string[] {
  const normalized = normalizeSearchValue(value);
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const match of normalized.matchAll(
    /[\p{L}\p{N}]+|\p{Extended_Pictographic}/gu,
  )) {
    const token = match[0]?.slice(0, MAX_TOKEN_LENGTH);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= MAX_UNIQUE_TOKENS) break;
  }
  return tokens;
}

export function normalizeDocument(
  document: SearchDocument,
): NormalizedSearchFields {
  const normalizedBody = normalizeSearchValue(document.body);
  const normalizedAttachmentName = normalizeSearchValue(
    document.attachmentName ?? "",
  );
  const normalizedUrl = normalizeSearchValue(document.url ?? "");
  const normalizedSenderId = normalizeSearchValue(document.senderId);
  const normalizedSenderDisplayName = normalizeSearchValue(
    document.senderName,
  );
  const normalizedSenderName =
    `${normalizedSenderDisplayName} ${normalizedSenderId}`.trim();
  const normalizedRoomName = normalizeSearchValue(
    `${document.roomName} ${document.roomId}`,
  );

  return {
    normalizedBody,
    normalizedAttachmentName,
    normalizedUrl,
    normalizedSenderId,
    normalizedSenderDisplayName,
    normalizedSenderName,
    normalizedRoomName,
    tokens: tokenizeSearchValue(
      [
        normalizedBody,
        normalizedAttachmentName,
        normalizedUrl,
        normalizedSenderName,
        normalizedRoomName,
      ].join(" "),
    ),
  };
}

export function queryTokens(value: string): string[] {
  return tokenizeSearchValue(value);
}

function includesAny(field: string, query: string, tokens: readonly string[]): boolean {
  return Boolean(
    field &&
      (field.includes(query) || tokens.some((token) => field.includes(token))),
  );
}

export function matchedFieldsForDocument(
  fields: NormalizedSearchFields,
  normalizedQuery: string,
  tokens: readonly string[],
): SearchMatchedField[] {
  const matched: SearchMatchedField[] = [];
  if (includesAny(fields.normalizedBody, normalizedQuery, tokens)) {
    matched.push("body");
  }
  if (
    includesAny(fields.normalizedAttachmentName, normalizedQuery, tokens)
  ) {
    matched.push("attachment");
  }
  if (includesAny(fields.normalizedUrl, normalizedQuery, tokens)) {
    matched.push("url");
  }
  if (includesAny(fields.normalizedSenderName, normalizedQuery, tokens)) {
    matched.push("sender");
  }
  if (includesAny(fields.normalizedRoomName, normalizedQuery, tokens)) {
    matched.push("room");
  }
  return matched;
}

interface SnippetSource {
  readonly value: string;
  readonly normalized: string;
}

function chooseSnippetSource(
  document: SearchDocument,
  fields: NormalizedSearchFields,
  query: string,
  tokens: readonly string[],
): SnippetSource {
  const sources: SnippetSource[] = [
    { value: document.body, normalized: fields.normalizedBody },
    {
      value: document.attachmentName ?? "",
      normalized: fields.normalizedAttachmentName,
    },
    { value: document.url ?? "", normalized: fields.normalizedUrl },
    { value: document.senderName, normalized: fields.normalizedSenderName },
    { value: document.roomName, normalized: fields.normalizedRoomName },
  ];
  return (
    sources.find(({ normalized }) => includesAny(normalized, query, tokens)) ??
    sources.find(({ value }) => Boolean(value)) ?? { value: "", normalized: "" }
  );
}

function firstMatch(
  source: string,
  normalizedQuery: string,
  tokens: readonly string[],
): { start: number; length: number } | undefined {
  const lowered = source.toLocaleLowerCase("en-US");
  const candidates = [normalizedQuery, ...tokens]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  for (const candidate of candidates) {
    const index = lowered.indexOf(candidate);
    if (index >= 0) return { start: index, length: candidate.length };
  }
  return undefined;
}

export function createSnippet(
  document: SearchDocument,
  fields: NormalizedSearchFields,
  normalizedQuery: string,
  tokens: readonly string[],
  maximumLength = DEFAULT_SNIPPET_LENGTH,
): SearchSnippet {
  const source = chooseSnippetSource(
    document,
    fields,
    normalizedQuery,
    tokens,
  ).value.replace(/\s+/gu, " ").trim();
  if (!source) return { text: "", highlights: [] };

  const match = firstMatch(source, normalizedQuery, tokens);
  if (source.length <= maximumLength) {
    const highlights: SearchHighlight[] = match
      ? [{ start: match.start, end: match.start + match.length }]
      : [];
    return { text: source, highlights };
  }

  const desiredStart = match
    ? Math.max(0, match.start - Math.floor(maximumLength * 0.35))
    : 0;
  let start = desiredStart;
  if (start > 0) {
    const nextSpace = source.indexOf(" ", start);
    if (nextSpace >= 0 && nextSpace - start < 24) start = nextSpace + 1;
  }
  const end = Math.min(source.length, start + maximumLength);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < source.length ? "…" : "";
  const text = `${prefix}${source.slice(start, end).trimEnd()}${suffix}`;
  if (!match || match.start < start || match.start >= end) {
    return { text, highlights: [] };
  }
  const highlightStart = prefix.length + match.start - start;
  return {
    text,
    highlights: [
      {
        start: highlightStart,
        end: Math.min(text.length - suffix.length, highlightStart + match.length),
      },
    ],
  };
}
