export type SearchDocumentKind = "message" | "file" | "link";

export type SearchMatchedField =
  | "body"
  | "attachment"
  | "url"
  | "sender"
  | "room";

/**
 * The application-facing representation of one searchable Matrix event.
 *
 * `id` must remain stable when an event is edited. Upserting the same ID
 * replaces its indexed terms, which is how edits are applied without leaving
 * stale matches behind.
 */
export interface SearchDocument {
  readonly id: string;
  readonly roomId: string;
  readonly eventId?: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly roomName: string;
  readonly body: string;
  readonly timestamp: number;
  readonly kind: SearchDocumentKind;
  readonly attachmentName?: string;
  readonly mimeType?: string;
  readonly url?: string;
  readonly encrypted: boolean;
}

export interface SearchQuery {
  readonly text?: string;
  readonly roomId?: string | readonly string[];
  readonly senderId?: string | readonly string[];
  /**
   * Exact sender MXIDs that must never be returned. This is applied in the
   * synchronous in-memory query path so a recently blocked account cannot
   * flash in results while its persisted documents are being removed.
   */
  readonly excludedSenderIds?: string | readonly string[];
  /**
   * Matches an exact sender MXID or a normalized substring of the event's
   * historical sender display name. This does not require a directory lookup.
   */
  readonly sender?: string;
  /** Inclusive lower timestamp bound. */
  readonly since?: number;
  /** Inclusive upper timestamp bound. */
  readonly until?: number;
  readonly hasAttachment?: boolean;
  readonly kind?: SearchDocumentKind | readonly SearchDocumentKind[];
  readonly limit?: number;
  readonly offset?: number;
  /** Defaults to true for Teams-like search-as-you-type behavior. */
  readonly prefixMatch?: boolean;
}

export interface SearchHighlight {
  readonly start: number;
  readonly end: number;
}

export interface SearchSnippet {
  readonly text: string;
  readonly highlights: readonly SearchHighlight[];
}

export interface SearchHit {
  readonly document: SearchDocument;
  readonly score: number;
  readonly matchedFields: readonly SearchMatchedField[];
  readonly snippet: SearchSnippet;
}

export interface SearchResponse {
  readonly hits: readonly SearchHit[];
  readonly totalHits: number;
  readonly hasMore: boolean;
  readonly searchedDocumentCount: number;
  readonly hydrationState: SearchHydrationState;
  readonly durationMs: number;
}

export type SearchHydrationState =
  | "idle"
  | "hydrating"
  | "ready"
  | "failed"
  | "closed";

export interface SearchIndexStats {
  readonly sessionId: string;
  readonly persistent: boolean;
  readonly hydrationState: SearchHydrationState;
  /** Documents currently available to synchronous searches. */
  readonly hydratedDocumentCount: number;
  /** Documents saved for this session in IndexedDB. */
  readonly indexedDocumentCount: number;
  readonly hydrationProgress: number;
  readonly roomCount: number;
}

export interface SearchRoomCheckpoint {
  readonly roomId: string;
  /** Matrix pagination token from which the next older page should be loaded. */
  readonly nextBatchToken?: string;
  readonly oldestIndexedTimestamp?: number;
  readonly newestIndexedTimestamp?: number;
  /** Newest indexed Matrix event, used for identity-based catch-up. */
  readonly newestEventId?: string;
  readonly indexedDocumentCount: number;
  /** Events inspected during history backfill, including non-message events. */
  readonly scannedEventCount: number;
  /** Events that were unavailable to search because decryption failed. */
  readonly decryptionFailureCount: number;
  readonly complete: boolean;
  readonly updatedAt: number;
}

export interface SearchRoomCheckpointUpdate {
  readonly roomId: string;
  /**
   * `undefined` preserves the prior token, while `null` explicitly clears it.
   */
  readonly nextBatchToken?: string | null;
  readonly oldestIndexedTimestamp?: number;
  readonly newestIndexedTimestamp?: number;
  /** `null` explicitly clears a previously saved event marker. */
  readonly newestEventId?: string | null;
  readonly indexedDocumentCount?: number;
  readonly scannedEventCount?: number;
  readonly decryptionFailureCount?: number;
  readonly complete?: boolean;
  readonly updatedAt?: number;
}

export interface SearchCoverage {
  readonly indexedDocumentCount: number;
  readonly hydratedDocumentCount: number;
  readonly roomCount: number;
  readonly completedRoomCount: number;
  readonly hydrationState: SearchHydrationState;
  readonly rooms: readonly SearchRoomCheckpoint[];
}

export interface SearchMutationResult {
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
  readonly indexedDocumentCount: number;
}

export type SearchPersistenceMode = "preferred" | "required" | "memory-only";

export interface OpenSearchIndexOptions {
  readonly sessionId: string;
  readonly databaseName?: string;
  readonly persistence?: SearchPersistenceMode;
  /** Number of records normalized or hydrated before yielding to the UI. */
  readonly batchSize?: number;
  /**
   * Injection point for tests and future worker scheduling. The default yields
   * with a zero-delay task so large imports do not monopolize the main thread.
   */
  readonly yieldToMain?: () => Promise<void>;
}

export type SearchProgressListener = (stats: SearchIndexStats) => void;

export interface MessageSearchIndex {
  readonly sessionId: string;
  readonly persistent: boolean;

  /**
   * Starts progressive IndexedDB hydration. Opening an index starts it
   * automatically; repeated calls return the same promise.
   */
  hydrate(): Promise<void>;
  /** Resolves when all persisted documents are available to synchronous search. */
  ready(): Promise<void>;
  search(query: string | SearchQuery): SearchResponse;

  upsertDocuments(
    documents: readonly SearchDocument[],
  ): Promise<SearchMutationResult>;
  removeDocuments(documentIds: readonly string[]): Promise<SearchMutationResult>;
  redactDocument(documentId: string): Promise<SearchMutationResult>;
  removeSender(senderId: string): Promise<SearchMutationResult>;
  removeSenders(senderIds: readonly string[]): Promise<SearchMutationResult>;
  removeRoom(roomId: string): Promise<SearchMutationResult>;
  clear(): Promise<void>;

  setRoomCheckpoint(
    update: SearchRoomCheckpointUpdate,
  ): Promise<SearchRoomCheckpoint>;
  getRoomCheckpoint(roomId: string): Promise<SearchRoomCheckpoint | undefined>;
  listRoomCheckpoints(): Promise<readonly SearchRoomCheckpoint[]>;
  getCoverage(): Promise<SearchCoverage>;
  getStats(): SearchIndexStats;
  onProgress(listener: SearchProgressListener): () => void;
  close(): void;
}
