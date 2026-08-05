export {
  DEFAULT_SEARCH_DATABASE_NAME,
  SEARCH_DATABASE_VERSION,
  deleteSearchDatabase,
  SearchIndexUnavailableError,
} from "./database";
export {
  openMessageSearchIndex,
  DelimaMessageSearchIndex,
  SearchIndexClosedError,
  SearchIndexValidationError,
} from "./message-search-index";
export type {
  MessageSearchIndex,
  OpenSearchIndexOptions,
  SearchCoverage,
  SearchDocument,
  SearchDocumentKind,
  SearchHighlight,
  SearchHit,
  SearchHydrationState,
  SearchIndexStats,
  SearchMatchedField,
  SearchMutationResult,
  SearchPersistenceMode,
  SearchProgressListener,
  SearchQuery,
  SearchResponse,
  SearchRoomCheckpoint,
  SearchRoomCheckpointUpdate,
  SearchSnippet,
} from "./types";
