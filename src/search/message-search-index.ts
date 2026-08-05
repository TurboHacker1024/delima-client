import type { IDBPTransaction } from "idb";
import {
  openSearchDatabase,
  type SearchDatabase,
  type StoredSearchCheckpoint,
  type StoredSearchDocument,
} from "./database";
import { MemorySearchIndex } from "./memory-index";
import { normalizeDocument } from "./text";
import type {
  MessageSearchIndex,
  OpenSearchIndexOptions,
  SearchCoverage,
  SearchDocument,
  SearchHydrationState,
  SearchIndexStats,
  SearchMutationResult,
  SearchProgressListener,
  SearchQuery,
  SearchResponse,
  SearchRoomCheckpoint,
  SearchRoomCheckpointUpdate,
} from "./types";

const DEFAULT_BATCH_SIZE = 500;
const MINIMUM_BATCH_SIZE = 25;
const MAXIMUM_BATCH_SIZE = 2_000;
const LAST_STRING_KEY = "\uffff\uffff";

type SearchWriteTransaction = IDBPTransaction<
  import("./database").SearchDatabase extends import("idb").IDBPDatabase<
    infer Schema
  >
    ? Schema
    : never,
  ("documents" | "checkpoints")[],
  "readwrite"
>;

function defaultYield(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function clampBatchSize(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_BATCH_SIZE;
  return Math.max(
    MINIMUM_BATCH_SIZE,
    Math.min(MAXIMUM_BATCH_SIZE, Math.floor(value ?? DEFAULT_BATCH_SIZE)),
  );
}

function validateNonEmpty(value: string, field: string): void {
  if (!value.trim()) {
    throw new SearchIndexValidationError(`${field} is required.`);
  }
}

function validateDocument(document: SearchDocument): void {
  validateNonEmpty(document.id, "Document ID");
  validateNonEmpty(document.roomId, "Room ID");
  validateNonEmpty(document.senderId, "Sender ID");
  validateNonEmpty(document.senderName, "Sender name");
  validateNonEmpty(document.roomName, "Room name");
  if (!Number.isFinite(document.timestamp)) {
    throw new SearchIndexValidationError("Document timestamp must be finite.");
  }
  if (!["message", "file", "link"].includes(document.kind)) {
    throw new SearchIndexValidationError("Document kind is invalid.");
  }
}

function checkpointKey(sessionId: string, roomId: string): [string, string] {
  return [sessionId, roomId];
}

function defaultCheckpoint(
  sessionId: string,
  roomId: string,
  updatedAt = Date.now(),
): StoredSearchCheckpoint {
  return {
    sessionId,
    roomId,
    indexedDocumentCount: 0,
    scannedEventCount: 0,
    decryptionFailureCount: 0,
    complete: false,
    updatedAt,
  };
}

function publicCheckpoint(
  checkpoint: StoredSearchCheckpoint,
): SearchRoomCheckpoint {
  return {
    roomId: checkpoint.roomId,
    ...(checkpoint.nextBatchToken
      ? { nextBatchToken: checkpoint.nextBatchToken }
      : {}),
    ...(checkpoint.oldestIndexedTimestamp !== undefined
      ? { oldestIndexedTimestamp: checkpoint.oldestIndexedTimestamp }
      : {}),
    ...(checkpoint.newestIndexedTimestamp !== undefined
      ? { newestIndexedTimestamp: checkpoint.newestIndexedTimestamp }
      : {}),
    ...(checkpoint.newestEventId
      ? { newestEventId: checkpoint.newestEventId }
      : {}),
    indexedDocumentCount: checkpoint.indexedDocumentCount,
    scannedEventCount: checkpoint.scannedEventCount ?? 0,
    decryptionFailureCount: checkpoint.decryptionFailureCount ?? 0,
    complete: checkpoint.complete,
    updatedAt: checkpoint.updatedAt,
  };
}

interface CheckpointCandidate {
  readonly timestamp: number;
  readonly eventId?: string;
}

function checkpointWithDelta(
  current: StoredSearchCheckpoint,
  delta: number,
  candidates: readonly CheckpointCandidate[],
  updatedAt: number,
): StoredSearchCheckpoint {
  let oldest: number | undefined;
  let newest: number | undefined;
  let newestEventId: string | undefined;
  for (const candidate of candidates) {
    oldest =
      oldest === undefined
        ? candidate.timestamp
        : Math.min(oldest, candidate.timestamp);
    if (newest === undefined || candidate.timestamp >= newest) {
      newest = candidate.timestamp;
      newestEventId = candidate.eventId;
    }
  }
  const replacesNewestMarker =
    newest !== undefined &&
    (current.newestIndexedTimestamp === undefined ||
      newest >= current.newestIndexedTimestamp);
  return {
    ...current,
    indexedDocumentCount: Math.max(0, current.indexedDocumentCount + delta),
    scannedEventCount: current.scannedEventCount ?? 0,
    decryptionFailureCount: current.decryptionFailureCount ?? 0,
    ...(oldest !== undefined
      ? {
          oldestIndexedTimestamp:
            current.oldestIndexedTimestamp === undefined
              ? oldest
              : Math.min(current.oldestIndexedTimestamp, oldest),
        }
      : {}),
    ...(newest !== undefined
      ? {
          newestIndexedTimestamp:
            current.newestIndexedTimestamp === undefined
              ? newest
              : Math.max(current.newestIndexedTimestamp, newest),
        }
      : {}),
    ...(replacesNewestMarker && newestEventId
      ? { newestEventId }
      : current.newestEventId
        ? { newestEventId: current.newestEventId }
        : {}),
    updatedAt,
  };
}

function normalizeStoredDocument(
  sessionId: string,
  document: SearchDocument,
  indexedAt: number,
): StoredSearchDocument {
  const normalized = normalizeDocument(document);
  return {
    sessionId,
    id: document.id,
    roomId: document.roomId,
    ...(document.eventId ? { eventId: document.eventId } : {}),
    senderId: document.senderId,
    senderName: document.senderName,
    roomName: document.roomName,
    body: document.body,
    timestamp: document.timestamp,
    kind: document.kind,
    ...(document.attachmentName
      ? { attachmentName: document.attachmentName }
      : {}),
    ...(document.mimeType ? { mimeType: document.mimeType } : {}),
    ...(document.url ? { url: document.url } : {}),
    encrypted: document.encrypted,
    ...normalized,
    indexedAt,
  };
}

function chunked<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function newestUniqueDocuments(
  documents: readonly SearchDocument[],
): SearchDocument[] {
  const unique = new Map<string, SearchDocument>();
  for (const document of documents) {
    const existing = unique.get(document.id);
    if (!existing || document.timestamp >= existing.timestamp) {
      unique.set(document.id, document);
    }
  }
  return [...unique.values()];
}

function maximumIndexedAt(
  records: readonly StoredSearchDocument[],
): number {
  let maximum = 0;
  for (const record of records) maximum = Math.max(maximum, record.indexedAt);
  return maximum;
}

export class DelimaMessageSearchIndex implements MessageSearchIndex {
  readonly #memory = new MemorySearchIndex();
  readonly #batchSize: number;
  readonly #yieldToMain: () => Promise<void>;
  readonly #listeners = new Set<SearchProgressListener>();
  readonly #checkpoints = new Map<string, StoredSearchCheckpoint>();
  readonly #database: SearchDatabase | undefined;
  #hydrationState: SearchHydrationState = "idle";
  #hydrationPromise: Promise<void> | undefined;
  #metadataPromise: Promise<void> | undefined;
  #writeQueue: Promise<void> = Promise.resolve();
  #indexedDocumentCount = 0;
  #hydratedPersistentCount = 0;
  #lastWriteStamp = Date.now();
  #closed = false;

  constructor(
    readonly sessionId: string,
    database: SearchDatabase | undefined,
    options: Pick<OpenSearchIndexOptions, "batchSize" | "yieldToMain">,
  ) {
    this.#database = database;
    this.#batchSize = clampBatchSize(options.batchSize);
    this.#yieldToMain = options.yieldToMain ?? defaultYield;
  }

  get persistent(): boolean {
    return Boolean(this.#database);
  }

  hydrate(): Promise<void> {
    this.#assertOpen();
    if (this.#hydrationPromise) return this.#hydrationPromise;
    this.#hydrationPromise = this.#performHydration();
    // Hydration is deliberately eager. Attach a handler immediately so a
    // storage failure cannot become an unhandled rejection before ready().
    void this.#hydrationPromise.catch(() => undefined);
    return this.#hydrationPromise;
  }

  ready(): Promise<void> {
    return this.hydrate();
  }

  search(query: string | SearchQuery): SearchResponse {
    this.#assertOpen();
    return this.#memory.search(query, this.#hydrationState);
  }

  async upsertDocuments(
    documents: readonly SearchDocument[],
  ): Promise<SearchMutationResult> {
    this.#assertOpen();
    documents.forEach(validateDocument);
    const unique = newestUniqueDocuments(documents);
    if (!unique.length) {
      await this.#ensureMetadata();
      return this.#mutationResult();
    }

    return this.#enqueueWrite(async () => {
      let inserted = 0;
      let updated = 0;
      for (const chunk of chunked(unique, this.#batchSize)) {
        const result = this.#database
          ? await this.#persistUpserts(chunk)
          : this.#applyMemoryUpserts(chunk);
        inserted += result.inserted;
        updated += result.updated;
        if (unique.length > this.#batchSize) await this.#yieldToMain();
      }
      this.#emitProgress();
      return this.#mutationResult({ inserted, updated });
    });
  }

  async removeDocuments(
    documentIds: readonly string[],
  ): Promise<SearchMutationResult> {
    this.#assertOpen();
    const unique = [...new Set(documentIds.filter(Boolean))];
    if (!unique.length) {
      await this.#ensureMetadata();
      return this.#mutationResult();
    }

    return this.#enqueueWrite(async () => {
      let removed = 0;
      for (const chunk of chunked(unique, this.#batchSize)) {
        removed += this.#database
          ? await this.#persistRemovals(chunk)
          : this.#applyMemoryRemovals(chunk);
        if (unique.length > this.#batchSize) await this.#yieldToMain();
      }
      this.#emitProgress();
      return this.#mutationResult({ removed });
    });
  }

  redactDocument(documentId: string): Promise<SearchMutationResult> {
    return this.removeDocuments([documentId]);
  }

  removeSender(senderId: string): Promise<SearchMutationResult> {
    validateNonEmpty(senderId, "Sender ID");
    return this.removeSenders([senderId]);
  }

  async removeSenders(
    senderIds: readonly string[],
  ): Promise<SearchMutationResult> {
    this.#assertOpen();
    const unique = [
      ...new Set(senderIds.map((senderId) => senderId.trim()).filter(Boolean)),
    ];
    if (!unique.length) {
      await this.#ensureMetadata();
      return this.#mutationResult();
    }

    return this.#enqueueWrite(async () => {
      const documents = this.#database
        ? await this.#removePersistedSenders(unique)
        : unique.flatMap((senderId) =>
            this.#memory.getSenderDocuments(senderId),
          );
      const records = [
        ...new Map(documents.map((document) => [document.id, document])).values(),
      ];
      const stamp = this.#nextStamp(maximumIndexedAt(records));
      const roomDeltas = new Map<string, number>();
      for (const record of records) {
        roomDeltas.set(
          record.roomId,
          (roomDeltas.get(record.roomId) ?? 0) - 1,
        );
        this.#memory.remove(record.id, stamp);
      }
      if (!this.#database) {
        this.#applyCheckpointDeltas(roomDeltas, new Map());
        this.#clearRemovedNewestMarkers(records);
      }
      this.#indexedDocumentCount = Math.max(
        0,
        this.#indexedDocumentCount - records.length,
      );
      this.#emitProgress();
      return this.#mutationResult({ removed: records.length });
    });
  }

  async removeRoom(roomId: string): Promise<SearchMutationResult> {
    this.#assertOpen();
    validateNonEmpty(roomId, "Room ID");
    return this.#enqueueWrite(async () => {
      const documents = this.#database
        ? await this.#removePersistedRoom(roomId)
        : this.#memory.getRoomDocuments(roomId);
      const stamp = this.#nextStamp(maximumIndexedAt(documents));
      const removedFromMemory = this.#memory.removeRoom(roomId, stamp);
      const removed = this.#database ? documents.length : removedFromMemory;
      this.#indexedDocumentCount = Math.max(
        0,
        this.#indexedDocumentCount - removed,
      );
      this.#checkpoints.delete(roomId);
      this.#emitProgress();
      return this.#mutationResult({ removed });
    });
  }

  async clear(): Promise<void> {
    this.#assertOpen();
    await this.#enqueueWrite(async () => {
      let records: readonly StoredSearchDocument[] = [];
      if (this.#database) {
        const transaction = this.#database.transaction(
          ["documents", "checkpoints"],
          "readwrite",
          { durability: "relaxed" },
        );
        const documentStore = transaction.objectStore("documents");
        const checkpointStore = transaction.objectStore("checkpoints");
        const [persistedRecords, documentKeys, checkpointKeys] =
          await Promise.all([
            documentStore.index("by-session").getAll(this.sessionId),
            documentStore.index("by-session").getAllKeys(this.sessionId),
            checkpointStore.index("by-session").getAllKeys(this.sessionId),
          ]);
        records = persistedRecords;
        await Promise.all([
          ...documentKeys.map((key) => documentStore.delete(key)),
          ...checkpointKeys.map((key) => checkpointStore.delete(key)),
        ]);
        await transaction.done;
      } else {
        records = [...this.#memory.getRoomDocumentCounts().keys()].flatMap(
          (roomId) => this.#memory.getRoomDocuments(roomId),
        );
      }
      const stamp = this.#nextStamp(maximumIndexedAt(records));
      this.#memory.clear(stamp);
      this.#checkpoints.clear();
      this.#indexedDocumentCount = 0;
      this.#hydratedPersistentCount = 0;
      this.#emitProgress();
    });
  }

  async setRoomCheckpoint(
    update: SearchRoomCheckpointUpdate,
  ): Promise<SearchRoomCheckpoint> {
    this.#assertOpen();
    validateNonEmpty(update.roomId, "Room ID");
    for (const timestamp of [
      update.oldestIndexedTimestamp,
      update.newestIndexedTimestamp,
      update.updatedAt,
    ]) {
      if (timestamp !== undefined && !Number.isFinite(timestamp)) {
        throw new SearchIndexValidationError(
          "Checkpoint timestamps must be finite.",
        );
      }
    }
    if (
      update.newestEventId !== undefined &&
      update.newestEventId !== null &&
      !update.newestEventId.trim()
    ) {
      throw new SearchIndexValidationError(
        "Checkpoint event ID must not be empty.",
      );
    }
    if (
      update.indexedDocumentCount !== undefined &&
      (!Number.isFinite(update.indexedDocumentCount) ||
        update.indexedDocumentCount < 0)
    ) {
      throw new SearchIndexValidationError(
        "Checkpoint document count must be non-negative.",
      );
    }
    for (const count of [
      update.scannedEventCount,
      update.decryptionFailureCount,
    ]) {
      if (count !== undefined && (!Number.isFinite(count) || count < 0)) {
        throw new SearchIndexValidationError(
          "Checkpoint event counts must be non-negative.",
        );
      }
    }

    return this.#enqueueWrite(async () => {
      const existing =
        (this.#database
          ? await this.#database.get(
              "checkpoints",
              checkpointKey(this.sessionId, update.roomId),
            )
          : this.#checkpoints.get(update.roomId)) ??
        defaultCheckpoint(this.sessionId, update.roomId);
      const checkpoint: StoredSearchCheckpoint = {
        ...existing,
        ...(update.nextBatchToken === undefined
          ? {}
          : update.nextBatchToken === null
            ? { nextBatchToken: undefined }
            : { nextBatchToken: update.nextBatchToken }),
        ...(update.oldestIndexedTimestamp !== undefined
          ? { oldestIndexedTimestamp: update.oldestIndexedTimestamp }
          : {}),
        ...(update.newestIndexedTimestamp !== undefined
          ? { newestIndexedTimestamp: update.newestIndexedTimestamp }
          : {}),
        ...(update.newestEventId === undefined
          ? {}
          : { newestEventId: update.newestEventId ?? undefined }),
        ...(update.indexedDocumentCount !== undefined
          ? {
              indexedDocumentCount: Math.floor(update.indexedDocumentCount),
            }
          : {}),
        ...(update.scannedEventCount !== undefined
          ? { scannedEventCount: Math.floor(update.scannedEventCount) }
          : { scannedEventCount: existing.scannedEventCount ?? 0 }),
        ...(update.decryptionFailureCount !== undefined
          ? {
              decryptionFailureCount: Math.floor(
                update.decryptionFailureCount,
              ),
            }
          : {
              decryptionFailureCount:
                existing.decryptionFailureCount ?? 0,
            }),
        ...(update.complete !== undefined ? { complete: update.complete } : {}),
        updatedAt: update.updatedAt ?? Date.now(),
      };
      if (this.#database) {
        await this.#database.put("checkpoints", checkpoint);
      }
      this.#checkpoints.set(update.roomId, checkpoint);
      this.#emitProgress();
      return publicCheckpoint(checkpoint);
    });
  }

  async getRoomCheckpoint(
    roomId: string,
  ): Promise<SearchRoomCheckpoint | undefined> {
    this.#assertOpen();
    validateNonEmpty(roomId, "Room ID");
    const checkpoint =
      this.#checkpoints.get(roomId) ??
      (this.#database
        ? await this.#database.get(
            "checkpoints",
            checkpointKey(this.sessionId, roomId),
          )
        : undefined);
    if (!checkpoint) return undefined;
    this.#checkpoints.set(roomId, checkpoint);
    return publicCheckpoint(checkpoint);
  }

  async listRoomCheckpoints(): Promise<readonly SearchRoomCheckpoint[]> {
    this.#assertOpen();
    const checkpoints = this.#database
      ? await this.#database.getAllFromIndex(
          "checkpoints",
          "by-session",
          this.sessionId,
        )
      : [...this.#checkpoints.values()];
    checkpoints.forEach((checkpoint) => {
      this.#checkpoints.set(checkpoint.roomId, checkpoint);
    });
    return checkpoints
      .map(publicCheckpoint)
      .sort((left, right) => {
        if (left.complete !== right.complete) return left.complete ? 1 : -1;
        if (left.updatedAt !== right.updatedAt) {
          return right.updatedAt - left.updatedAt;
        }
        return left.roomId.localeCompare(right.roomId);
      });
  }

  async getCoverage(): Promise<SearchCoverage> {
    await this.#ensureMetadata();
    const rooms = await this.listRoomCheckpoints();
    return {
      indexedDocumentCount: this.#indexedDocumentCount,
      hydratedDocumentCount: this.#memory.size,
      roomCount: rooms.length,
      completedRoomCount: rooms.filter(({ complete }) => complete).length,
      hydrationState: this.#hydrationState,
      rooms,
    };
  }

  getStats(): SearchIndexStats {
    const roomIds = new Set([
      ...this.#memory.getRoomDocumentCounts().keys(),
      ...this.#checkpoints.keys(),
    ]);
    const hydrationProgress =
      this.#hydrationState === "ready"
        ? 1
        : this.#indexedDocumentCount <= 0
          ? 0
          : Math.min(
              1,
              this.#hydratedPersistentCount / this.#indexedDocumentCount,
            );
    return {
      sessionId: this.sessionId,
      persistent: this.persistent,
      hydrationState: this.#hydrationState,
      hydratedDocumentCount: this.#memory.size,
      indexedDocumentCount: this.#indexedDocumentCount,
      hydrationProgress,
      roomCount: roomIds.size,
    };
  }

  onProgress(listener: SearchProgressListener): () => void {
    this.#assertOpen();
    this.#listeners.add(listener);
    listener(this.getStats());
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#hydrationState = "closed";
    this.#listeners.clear();
    this.#database?.close();
  }

  async #performHydration(): Promise<void> {
    this.#hydrationState = "hydrating";
    this.#emitProgress();
    if (!this.#database) {
      this.#hydrationState = "ready";
      this.#emitProgress();
      return;
    }

    try {
      await this.#ensureMetadata();
      if (this.#closed) return;
      this.#emitProgress();

      let afterId: string | undefined;
      while (!this.#closed) {
        const range = afterId
          ? IDBKeyRange.bound(
              [this.sessionId, afterId],
              [this.sessionId, LAST_STRING_KEY],
              true,
              false,
            )
          : IDBKeyRange.bound(
              [this.sessionId, ""],
              [this.sessionId, LAST_STRING_KEY],
            );
        const records = await this.#database.getAll(
          "documents",
          range,
          this.#batchSize,
        );
        if (!records.length || this.#closed) break;
        for (const record of records) {
          this.#lastWriteStamp = Math.max(
            this.#lastWriteStamp,
            record.indexedAt,
          );
          this.#memory.upsert(record);
          this.#hydratedPersistentCount += 1;
        }
        afterId = records.at(-1)?.id;
        this.#emitProgress();
        if (records.length < this.#batchSize) break;
        await this.#yieldToMain();
      }
      if (!this.#closed) {
        this.#hydrationState = "ready";
        this.#emitProgress();
      }
    } catch (error) {
      if (this.#closed) return;
      this.#hydrationState = "failed";
      this.#emitProgress();
      throw error;
    }
  }

  async #persistUpserts(
    documents: readonly SearchDocument[],
  ): Promise<{ inserted: number; updated: number }> {
    const database = this.#database;
    if (!database) return this.#applyMemoryUpserts(documents);
    const transaction = database.transaction(
      ["documents", "checkpoints"],
      "readwrite",
      { durability: "relaxed" },
    );
    const documentStore = transaction.objectStore("documents");
    const previous = await Promise.all(
      documents.map(({ id }) => documentStore.get([this.sessionId, id])),
    );
    const accepted = documents.flatMap((document, index) => {
      const oldRecord = previous[index];
      return oldRecord && oldRecord.timestamp > document.timestamp
        ? []
        : [{ document, oldRecord }];
    });
    if (!accepted.length) {
      await transaction.done;
      return { inserted: 0, updated: 0 };
    }
    const stamp = this.#nextStamp(
      Math.max(
        0,
        ...accepted.map(({ oldRecord }) => oldRecord?.indexedAt ?? 0),
      ),
    );
    const records = accepted.map(({ document }) =>
      normalizeStoredDocument(this.sessionId, document, stamp),
    );
    await Promise.all(records.map((record) => documentStore.put(record)));
    const roomDeltas = new Map<string, number>();
    const roomCandidates = new Map<string, CheckpointCandidate[]>();
    records.forEach((record, index) => {
      const oldRecord = accepted[index]?.oldRecord;
      if (!oldRecord) {
        roomDeltas.set(
          record.roomId,
          (roomDeltas.get(record.roomId) ?? 0) + 1,
        );
      } else if (oldRecord.roomId !== record.roomId) {
        roomDeltas.set(
          oldRecord.roomId,
          (roomDeltas.get(oldRecord.roomId) ?? 0) - 1,
        );
        roomDeltas.set(
          record.roomId,
          (roomDeltas.get(record.roomId) ?? 0) + 1,
        );
      }
      const candidates = roomCandidates.get(record.roomId) ?? [];
      candidates.push({
        timestamp: record.timestamp,
        ...(record.eventId ? { eventId: record.eventId } : {}),
      });
      roomCandidates.set(record.roomId, candidates);
    });
    await this.#updateCheckpointDeltas(
      transaction,
      roomDeltas,
      roomCandidates,
    );
    await transaction.done;

    records.forEach((record) => this.#memory.upsert(record));
    const inserted = accepted.filter(({ oldRecord }) => !oldRecord).length;
    this.#indexedDocumentCount += inserted;
    return { inserted, updated: records.length - inserted };
  }

  #applyMemoryUpserts(
    documents: readonly SearchDocument[],
  ): { inserted: number; updated: number } {
    const previous = documents.map(({ id }) => this.#memory.get(id));
    const accepted = documents.flatMap((document, index) => {
      const oldRecord = previous[index];
      return oldRecord && oldRecord.timestamp > document.timestamp
        ? []
        : [{ document, oldRecord }];
    });
    if (!accepted.length) return { inserted: 0, updated: 0 };
    const stamp = this.#nextStamp(
      Math.max(
        0,
        ...accepted.map(({ oldRecord }) => oldRecord?.indexedAt ?? 0),
      ),
    );
    const records = accepted.map(({ document }) =>
      normalizeStoredDocument(this.sessionId, document, stamp),
    );
    const roomDeltas = new Map<string, number>();
    const roomCandidates = new Map<string, CheckpointCandidate[]>();
    records.forEach((record, index) => {
      const oldRecord = accepted[index]?.oldRecord;
      if (!oldRecord) {
        roomDeltas.set(
          record.roomId,
          (roomDeltas.get(record.roomId) ?? 0) + 1,
        );
      } else if (oldRecord.roomId !== record.roomId) {
        roomDeltas.set(
          oldRecord.roomId,
          (roomDeltas.get(oldRecord.roomId) ?? 0) - 1,
        );
        roomDeltas.set(
          record.roomId,
          (roomDeltas.get(record.roomId) ?? 0) + 1,
        );
      }
      const candidates = roomCandidates.get(record.roomId) ?? [];
      candidates.push({
        timestamp: record.timestamp,
        ...(record.eventId ? { eventId: record.eventId } : {}),
      });
      roomCandidates.set(record.roomId, candidates);
      this.#memory.upsert(record);
    });
    this.#applyCheckpointDeltas(roomDeltas, roomCandidates);
    const inserted = accepted.filter(({ oldRecord }) => !oldRecord).length;
    this.#indexedDocumentCount += inserted;
    return { inserted, updated: records.length - inserted };
  }

  async #persistRemovals(documentIds: readonly string[]): Promise<number> {
    const database = this.#database;
    if (!database) return this.#applyMemoryRemovals(documentIds);
    const transaction = database.transaction(
      ["documents", "checkpoints"],
      "readwrite",
      { durability: "relaxed" },
    );
    const documentStore = transaction.objectStore("documents");
    const previous = await Promise.all(
      documentIds.map((id) => documentStore.get([this.sessionId, id])),
    );
    await Promise.all(
      documentIds.map((id) => documentStore.delete([this.sessionId, id])),
    );
    const records = previous.filter(
      (record): record is StoredSearchDocument => Boolean(record),
    );
    const stamp = this.#nextStamp(maximumIndexedAt(records));
    const roomDeltas = new Map<string, number>();
    records.forEach(({ roomId }) => {
      roomDeltas.set(roomId, (roomDeltas.get(roomId) ?? 0) - 1);
    });
    await this.#updateCheckpointDeltas(transaction, roomDeltas, new Map());
    await transaction.done;

    documentIds.forEach((id) => this.#memory.remove(id, stamp));
    this.#indexedDocumentCount = Math.max(
      0,
      this.#indexedDocumentCount - records.length,
    );
    return records.length;
  }

  #applyMemoryRemovals(documentIds: readonly string[]): number {
    const records = documentIds
      .map((id) => this.#memory.get(id))
      .filter((record): record is StoredSearchDocument => Boolean(record));
    const stamp = this.#nextStamp(maximumIndexedAt(records));
    const roomDeltas = new Map<string, number>();
    records.forEach(({ roomId }) => {
      roomDeltas.set(roomId, (roomDeltas.get(roomId) ?? 0) - 1);
    });
    documentIds.forEach((id) => this.#memory.remove(id, stamp));
    this.#applyCheckpointDeltas(roomDeltas, new Map());
    this.#indexedDocumentCount = Math.max(
      0,
      this.#indexedDocumentCount - records.length,
    );
    return records.length;
  }

  async #removePersistedRoom(
    roomId: string,
  ): Promise<readonly StoredSearchDocument[]> {
    const database = this.#database;
    if (!database) return [];
    const transaction = database.transaction(
      ["documents", "checkpoints"],
      "readwrite",
      { durability: "relaxed" },
    );
    const documentStore = transaction.objectStore("documents");
    const checkpointStore = transaction.objectStore("checkpoints");
    const records = await documentStore
      .index("by-session-room")
      .getAll([this.sessionId, roomId]);
    await Promise.all([
      ...records.map(({ id }) =>
        documentStore.delete([this.sessionId, id]),
      ),
      checkpointStore.delete(checkpointKey(this.sessionId, roomId)),
    ]);
    await transaction.done;
    return records;
  }

  async #removePersistedSenders(
    senderIds: readonly string[],
  ): Promise<readonly StoredSearchDocument[]> {
    const database = this.#database;
    if (!database) return [];
    const transaction = database.transaction(
      ["documents", "checkpoints"],
      "readwrite",
      { durability: "relaxed" },
    );
    const documentStore = transaction.objectStore("documents");
    const senderIndex = documentStore.index("by-session-sender");
    const matching = await Promise.all(
      senderIds.map((senderId) =>
        senderIndex.getAll([this.sessionId, senderId]),
      ),
    );
    const records = [
      ...new Map(
        matching.flat().map((record) => [record.id, record]),
      ).values(),
    ];
    await Promise.all(
      records.map(({ id }) =>
        documentStore.delete([this.sessionId, id]),
      ),
    );
    const roomDeltas = new Map<string, number>();
    for (const { roomId } of records) {
      roomDeltas.set(roomId, (roomDeltas.get(roomId) ?? 0) - 1);
    }
    await this.#updateCheckpointDeltas(transaction, roomDeltas, new Map());
    const checkpointStore = transaction.objectStore("checkpoints");
    const removedIdsByRoom = new Map<string, Set<string>>();
    for (const record of records) {
      const ids = removedIdsByRoom.get(record.roomId) ?? new Set<string>();
      ids.add(record.id);
      removedIdsByRoom.set(record.roomId, ids);
    }
    for (const [roomId, removedIds] of removedIdsByRoom) {
      const checkpoint = await checkpointStore.get(
        checkpointKey(this.sessionId, roomId),
      );
      if (!checkpoint?.newestEventId || !removedIds.has(checkpoint.newestEventId)) {
        continue;
      }
      const repaired = { ...checkpoint };
      Reflect.deleteProperty(repaired, "newestEventId");
      await checkpointStore.put(repaired);
      this.#checkpoints.set(roomId, repaired);
    }
    await transaction.done;
    return records;
  }

  #clearRemovedNewestMarkers(
    records: readonly StoredSearchDocument[],
  ): void {
    const removedIdsByRoom = new Map<string, Set<string>>();
    for (const record of records) {
      const ids = removedIdsByRoom.get(record.roomId) ?? new Set<string>();
      ids.add(record.id);
      removedIdsByRoom.set(record.roomId, ids);
    }
    for (const [roomId, removedIds] of removedIdsByRoom) {
      const checkpoint = this.#checkpoints.get(roomId);
      if (!checkpoint?.newestEventId || !removedIds.has(checkpoint.newestEventId)) {
        continue;
      }
      const repaired = { ...checkpoint };
      Reflect.deleteProperty(repaired, "newestEventId");
      this.#checkpoints.set(roomId, repaired);
    }
  }

  async #updateCheckpointDeltas(
    transaction: SearchWriteTransaction,
    deltas: ReadonlyMap<string, number>,
    candidates: ReadonlyMap<string, readonly CheckpointCandidate[]>,
  ): Promise<void> {
    const store = transaction.objectStore("checkpoints");
    const roomIds = [...new Set([...deltas.keys(), ...candidates.keys()])];
    const existing = await Promise.all(
      roomIds.map((roomId) =>
        store.get(checkpointKey(this.sessionId, roomId)),
      ),
    );
    const updatedAt = Date.now();
    const checkpoints = roomIds.map((roomId, index) =>
      checkpointWithDelta(
        existing[index] ?? defaultCheckpoint(this.sessionId, roomId),
        deltas.get(roomId) ?? 0,
        candidates.get(roomId) ?? [],
        updatedAt,
      ),
    );
    await Promise.all(
      checkpoints.map((checkpoint) => store.put(checkpoint)),
    );
    for (const checkpoint of checkpoints) {
      this.#checkpoints.set(checkpoint.roomId, checkpoint);
    }
  }

  #applyCheckpointDeltas(
    deltas: ReadonlyMap<string, number>,
    candidates: ReadonlyMap<string, readonly CheckpointCandidate[]>,
  ): void {
    const roomIds = new Set([...deltas.keys(), ...candidates.keys()]);
    for (const roomId of roomIds) {
      const checkpoint = checkpointWithDelta(
        this.#checkpoints.get(roomId) ??
          defaultCheckpoint(this.sessionId, roomId),
        deltas.get(roomId) ?? 0,
        candidates.get(roomId) ?? [],
        Date.now(),
      );
      this.#checkpoints.set(roomId, checkpoint);
    }
  }

  #mutationResult(
    values: Partial<Pick<SearchMutationResult, "inserted" | "updated" | "removed">> = {},
  ): SearchMutationResult {
    return {
      inserted: values.inserted ?? 0,
      updated: values.updated ?? 0,
      removed: values.removed ?? 0,
      indexedDocumentCount: this.#indexedDocumentCount,
    };
  }

  #nextStamp(after = 0): number {
    this.#lastWriteStamp = Math.max(
      Date.now(),
      this.#lastWriteStamp + 1,
      after + 1,
    );
    return this.#lastWriteStamp;
  }

  #enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const afterMetadata = async (): Promise<T> => {
      await this.#ensureMetadata();
      return operation();
    };
    const result = this.#writeQueue.then(afterMetadata, afterMetadata);
    this.#writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  #ensureMetadata(): Promise<void> {
    if (this.#metadataPromise) return this.#metadataPromise;
    if (!this.#database) {
      this.#metadataPromise = Promise.resolve();
      return this.#metadataPromise;
    }
    this.#metadataPromise = Promise.all([
      this.#database.countFromIndex(
        "documents",
        "by-session",
        this.sessionId,
      ),
      this.#database.getAllFromIndex(
        "checkpoints",
        "by-session",
        this.sessionId,
      ),
    ]).then(([documentCount, checkpoints]) => {
      if (this.#closed) return;
      this.#indexedDocumentCount = documentCount;
      checkpoints.forEach((checkpoint) => {
        this.#checkpoints.set(checkpoint.roomId, checkpoint);
      });
    });
    return this.#metadataPromise;
  }

  #emitProgress(): void {
    if (this.#closed) return;
    const stats = this.getStats();
    for (const listener of this.#listeners) {
      try {
        listener(stats);
      } catch {
        // A UI listener must never interrupt indexing or persistence.
      }
    }
  }

  #assertOpen(): void {
    if (this.#closed) throw new SearchIndexClosedError();
  }
}

export async function openMessageSearchIndex(
  options: OpenSearchIndexOptions,
): Promise<MessageSearchIndex> {
  validateNonEmpty(options.sessionId, "Session ID");
  const persistence = options.persistence ?? "preferred";
  let database: SearchDatabase | undefined;
  if (persistence !== "memory-only") {
    try {
      database = await openSearchDatabase(options.databaseName);
    } catch (error) {
      if (persistence === "required") throw error;
    }
  }

  const index = new DelimaMessageSearchIndex(
    options.sessionId,
    database,
    options,
  );
  void index.hydrate();
  return index;
}

export class SearchIndexClosedError extends Error {
  readonly name = "SearchIndexClosedError";

  constructor() {
    super("The local search index is closed.");
  }
}

export class SearchIndexValidationError extends Error {
  readonly name = "SearchIndexValidationError";
}
