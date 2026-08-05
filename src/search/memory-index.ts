import type { StoredSearchDocument } from "./database";
import {
  createSnippet,
  matchedFieldsForDocument,
  normalizeSearchValue,
  queryTokens,
} from "./text";
import type {
  SearchDocument,
  SearchDocumentKind,
  SearchHit,
  SearchHydrationState,
  SearchQuery,
  SearchResponse,
} from "./types";

const DEFAULT_RESULT_LIMIT = 30;
const MAXIMUM_RESULT_LIMIT = 200;

function now(): number {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

function lowerBound(values: readonly string[], target: string): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((values[middle] ?? "") < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function toArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

function toDocument(record: StoredSearchDocument): SearchDocument {
  return {
    id: record.id,
    roomId: record.roomId,
    ...(record.eventId ? { eventId: record.eventId } : {}),
    senderId: record.senderId,
    senderName: record.senderName,
    roomName: record.roomName,
    body: record.body,
    timestamp: record.timestamp,
    kind: record.kind,
    ...(record.attachmentName
      ? { attachmentName: record.attachmentName }
      : {}),
    ...(record.mimeType ? { mimeType: record.mimeType } : {}),
    ...(record.url ? { url: record.url } : {}),
    encrypted: record.encrypted,
  };
}

function includesPrefix(field: string, token: string): boolean {
  if (!field || !token) return false;
  const index = field.indexOf(token);
  if (index === 0) return true;
  return index > 0 && !/[\p{L}\p{N}]/u.test(field[index - 1] ?? "");
}

function fieldTermScore(
  field: string,
  token: string,
  exactWeight: number,
): number {
  if (!field) return 0;
  if (field === token) return exactWeight * 1.6;
  if (` ${field} `.includes(` ${token} `)) return exactWeight;
  if (includesPrefix(field, token)) return exactWeight * 0.72;
  if (field.includes(token)) return exactWeight * 0.35;
  return 0;
}

function phraseScore(field: string, phrase: string, weight: number): number {
  if (!field || !phrase) return 0;
  if (field === phrase) return weight * 1.5;
  if (field.startsWith(phrase)) return weight * 1.2;
  if (field.includes(phrase)) return weight;
  return 0;
}

function compareHitQuality(left: SearchHit, right: SearchHit): number {
  if (left.score !== right.score) return left.score - right.score;
  if (left.document.timestamp !== right.document.timestamp) {
    return left.document.timestamp - right.document.timestamp;
  }
  return right.document.id.localeCompare(left.document.id);
}

/** Keeps only the best K hits, avoiding an O(n log n) full-result sort. */
class TopHitHeap {
  readonly #values: SearchHit[] = [];

  constructor(readonly capacity: number) {}

  add(hit: SearchHit): void {
    if (this.capacity <= 0) return;
    if (this.#values.length < this.capacity) {
      this.#values.push(hit);
      this.#bubbleUp(this.#values.length - 1);
      return;
    }
    const worst = this.#values[0];
    if (!worst || compareHitQuality(hit, worst) <= 0) return;
    this.#values[0] = hit;
    this.#sinkDown(0);
  }

  sorted(): SearchHit[] {
    return [...this.#values].sort((left, right) =>
      compareHitQuality(right, left),
    );
  }

  #bubbleUp(start: number): void {
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      const parentValue = this.#values[parent];
      const value = this.#values[index];
      if (!parentValue || !value || compareHitQuality(parentValue, value) <= 0) {
        return;
      }
      this.#values[parent] = value;
      this.#values[index] = parentValue;
      index = parent;
    }
  }

  #sinkDown(start: number): void {
    let index = start;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      const smallestValue = this.#values[smallest];
      const leftValue = this.#values[left];
      const rightValue = this.#values[right];
      if (
        leftValue &&
        smallestValue &&
        compareHitQuality(leftValue, smallestValue) < 0
      ) {
        smallest = left;
      }
      const candidate = this.#values[smallest];
      if (
        rightValue &&
        candidate &&
        compareHitQuality(rightValue, candidate) < 0
      ) {
        smallest = right;
      }
      if (smallest === index) return;
      const value = this.#values[index];
      const replacement = this.#values[smallest];
      if (!value || !replacement) return;
      this.#values[index] = replacement;
      this.#values[smallest] = value;
      index = smallest;
    }
  }
}

export class MemorySearchIndex {
  readonly #documents = new Map<string, StoredSearchDocument>();
  readonly #postings = new Map<string, Set<string>>();
  readonly #roomCounts = new Map<string, number>();
  readonly #documentTombstones = new Map<string, number>();
  readonly #roomTombstones = new Map<string, number>();
  #clearTombstone = 0;
  #sortedVocabulary: string[] | undefined;

  get size(): number {
    return this.#documents.size;
  }

  get roomCount(): number {
    return this.#roomCounts.size;
  }

  getRoomDocumentCounts(): ReadonlyMap<string, number> {
    return new Map(this.#roomCounts);
  }

  get(documentId: string): StoredSearchDocument | undefined {
    return this.#documents.get(documentId);
  }

  getRoomDocuments(roomId: string): readonly StoredSearchDocument[] {
    const documents: StoredSearchDocument[] = [];
    for (const document of this.#documents.values()) {
      if (document.roomId === roomId) documents.push(document);
    }
    return documents;
  }

  getSenderDocuments(senderId: string): readonly StoredSearchDocument[] {
    const documents: StoredSearchDocument[] = [];
    for (const document of this.#documents.values()) {
      if (document.senderId === senderId) documents.push(document);
    }
    return documents;
  }

  upsert(record: StoredSearchDocument): "inserted" | "updated" | "ignored" {
    const deletion = Math.max(
      this.#clearTombstone,
      this.#documentTombstones.get(record.id) ?? 0,
      this.#roomTombstones.get(record.roomId) ?? 0,
    );
    if (deletion >= record.indexedAt) return "ignored";

    const previous = this.#documents.get(record.id);
    if (previous && previous.indexedAt >= record.indexedAt) return "ignored";
    if (previous && previous.timestamp > record.timestamp) return "ignored";
    if (previous) this.#removeRecord(previous);
    this.#documents.set(record.id, record);
    for (const token of record.tokens) {
      let posting = this.#postings.get(token);
      if (!posting) {
        posting = new Set();
        this.#postings.set(token, posting);
      }
      posting.add(record.id);
    }
    this.#roomCounts.set(
      record.roomId,
      (this.#roomCounts.get(record.roomId) ?? 0) + 1,
    );
    this.#documentTombstones.delete(record.id);
    if ((this.#roomTombstones.get(record.roomId) ?? 0) < record.indexedAt) {
      this.#roomTombstones.delete(record.roomId);
    }
    this.#sortedVocabulary = undefined;
    return previous ? "updated" : "inserted";
  }

  remove(documentId: string, removedAt: number): boolean {
    this.#documentTombstones.set(
      documentId,
      Math.max(removedAt, this.#documentTombstones.get(documentId) ?? 0),
    );
    const record = this.#documents.get(documentId);
    if (!record || record.indexedAt > removedAt) return false;
    this.#removeRecord(record);
    return true;
  }

  removeRoom(roomId: string, removedAt: number): number {
    this.#roomTombstones.set(
      roomId,
      Math.max(removedAt, this.#roomTombstones.get(roomId) ?? 0),
    );
    let removed = 0;
    for (const record of this.#documents.values()) {
      if (record.roomId !== roomId || record.indexedAt > removedAt) continue;
      this.#documentTombstones.set(record.id, removedAt);
      this.#removeRecord(record);
      removed += 1;
    }
    return removed;
  }

  clear(clearedAt: number): void {
    this.#clearTombstone = Math.max(this.#clearTombstone, clearedAt);
    this.#documents.clear();
    this.#postings.clear();
    this.#roomCounts.clear();
    this.#documentTombstones.clear();
    this.#roomTombstones.clear();
    this.#sortedVocabulary = undefined;
  }

  search(
    rawQuery: string | SearchQuery,
    hydrationState: SearchHydrationState,
  ): SearchResponse {
    const startedAt = now();
    const query: SearchQuery =
      typeof rawQuery === "string" ? { text: rawQuery } : rawQuery;
    const normalizedText = normalizeSearchValue(query.text ?? "");
    const tokens = queryTokens(normalizedText);
    const prefixMatch = query.prefixMatch !== false;
    const roomIds = new Set(toArray(query.roomId));
    const senderIds = new Set(toArray(query.senderId));
    const excludedSenderIds = new Set(toArray(query.excludedSenderIds));
    const sender = query.sender?.trim() ?? "";
    const normalizedSender = normalizeSearchValue(sender);
    const kinds = new Set<SearchDocumentKind>(toArray(query.kind));
    const since = Number.isFinite(query.since) ? query.since : undefined;
    const until = Number.isFinite(query.until) ? query.until : undefined;
    const limit = Math.max(
      0,
      Math.min(
        MAXIMUM_RESULT_LIMIT,
        Math.floor(query.limit ?? DEFAULT_RESULT_LIMIT),
      ),
    );
    const requestedOffset =
      query.offset === undefined
        ? 0
        : Number.isFinite(query.offset)
          ? Math.floor(query.offset)
          : query.offset > 0
            ? Number.MAX_SAFE_INTEGER
            : 0;
    const offset = Math.max(
      0,
      Math.min(Number.MAX_SAFE_INTEGER, requestedOffset),
    );

    const candidateIds = normalizedText
      ? tokens.length
        ? this.#candidateIds(tokens, prefixMatch)
        : new Set<string>()
      : undefined;
    if (candidateIds?.size === 0 || limit === 0) {
      return {
        hits: [],
        totalHits: 0,
        hasMore: false,
        searchedDocumentCount: candidateIds?.size ?? this.#documents.size,
        hydrationState,
        durationMs: Math.max(0, now() - startedAt),
      };
    }

    const ids: Iterable<string> = candidateIds ?? this.#documents.keys();
    const maximumCandidates = candidateIds?.size ?? this.#documents.size;
    const heap = new TopHitHeap(
      Math.min(
        maximumCandidates,
        offset > Number.MAX_SAFE_INTEGER - limit
          ? Number.MAX_SAFE_INTEGER
          : limit + offset,
      ),
    );
    let totalHits = 0;
    let searchedDocumentCount = 0;

    for (const id of ids) {
      const record = this.#documents.get(id);
      if (!record) continue;
      searchedDocumentCount += 1;
      if (excludedSenderIds.has(record.senderId)) continue;
      if (roomIds.size && !roomIds.has(record.roomId)) continue;
      if (senderIds.size && !senderIds.has(record.senderId)) continue;
      if (
        normalizedSender &&
        (record.normalizedSenderId ??
          normalizeSearchValue(record.senderId)) !== normalizedSender &&
        (sender.startsWith("@") ||
          !(record.normalizedSenderDisplayName ??
            normalizeSearchValue(record.senderName)
          ).includes(normalizedSender))
      ) {
        continue;
      }
      if (kinds.size && !kinds.has(record.kind)) continue;
      if (since !== undefined && record.timestamp < since) continue;
      if (until !== undefined && record.timestamp > until) continue;
      const hasAttachment = Boolean(record.attachmentName);
      if (
        query.hasAttachment !== undefined &&
        hasAttachment !== query.hasAttachment
      ) {
        continue;
      }

      const score = normalizedText
        ? this.#score(record, normalizedText, tokens)
        : record.timestamp / 1_000_000_000_000;
      if (normalizedText && score <= 0) continue;
      totalHits += 1;

      const document = toDocument(record);
      const matchedFields = normalizedText
        ? matchedFieldsForDocument(record, normalizedText, tokens)
        : [];
      heap.add({
        document,
        score,
        matchedFields,
        snippet: createSnippet(
          document,
          record,
          normalizedText,
          tokens,
        ),
      });
    }

    const hits = heap.sorted().slice(offset, offset + limit);
    return {
      hits,
      totalHits,
      hasMore: offset + hits.length < totalHits,
      searchedDocumentCount,
      hydrationState,
      durationMs: Math.max(0, now() - startedAt),
    };
  }

  #removeRecord(record: StoredSearchDocument): void {
    this.#documents.delete(record.id);
    for (const token of record.tokens) {
      const posting = this.#postings.get(token);
      if (!posting) continue;
      posting.delete(record.id);
      if (posting.size === 0) this.#postings.delete(token);
    }
    const roomCount = (this.#roomCounts.get(record.roomId) ?? 1) - 1;
    if (roomCount <= 0) this.#roomCounts.delete(record.roomId);
    else this.#roomCounts.set(record.roomId, roomCount);
    this.#sortedVocabulary = undefined;
  }

  #candidateIds(tokens: readonly string[], prefixMatch: boolean): Set<string> {
    const postings = tokens
      .map((token) => this.#postingForQueryToken(token, prefixMatch))
      .sort((left, right) => left.size - right.size);
    const first = postings[0];
    if (!first) return new Set();
    const candidates = new Set(first);
    for (let index = 1; index < postings.length; index += 1) {
      const posting = postings[index];
      if (!posting) continue;
      for (const id of candidates) {
        if (!posting.has(id)) candidates.delete(id);
      }
      if (candidates.size === 0) break;
    }
    return candidates;
  }

  #postingForQueryToken(token: string, prefixMatch: boolean): Set<string> {
    const exact = this.#postings.get(token);
    if (!prefixMatch || token.length < 2) return new Set(exact ?? []);

    const result = new Set(exact ?? []);
    const vocabulary =
      this.#sortedVocabulary ??
      (this.#sortedVocabulary = [...this.#postings.keys()].sort());
    let index = lowerBound(vocabulary, token);
    while (index < vocabulary.length) {
      const candidate = vocabulary[index];
      if (!candidate?.startsWith(token)) break;
      const posting = this.#postings.get(candidate);
      posting?.forEach((id) => result.add(id));
      index += 1;
    }
    return result;
  }

  #score(
    record: StoredSearchDocument,
    normalizedText: string,
    tokens: readonly string[],
  ): number {
    let score = 0;
    for (const token of tokens) {
      const documentFrequency = this.#postings.get(token)?.size ?? 0;
      const inverseFrequency = Math.log(
        1 + (this.#documents.size + 1) / (documentFrequency + 1),
      );
      const fieldScore = Math.max(
        fieldTermScore(record.normalizedAttachmentName, token, 14),
        fieldTermScore(record.normalizedBody, token, 10),
        fieldTermScore(record.normalizedUrl, token, 8),
        fieldTermScore(record.normalizedSenderName, token, 5),
        fieldTermScore(record.normalizedRoomName, token, 3),
      );
      score += fieldScore * inverseFrequency;
    }

    score += Math.max(
      phraseScore(record.normalizedAttachmentName, normalizedText, 90),
      phraseScore(record.normalizedBody, normalizedText, 70),
      phraseScore(record.normalizedUrl, normalizedText, 50),
      phraseScore(record.normalizedSenderName, normalizedText, 35),
      phraseScore(record.normalizedRoomName, normalizedText, 20),
    );

    // Recency breaks otherwise-equal relevance ties without burying strong,
    // older exact matches beneath weak recent matches.
    score += Math.max(0, record.timestamp) / 10_000_000_000_000;
    return score;
  }
}
