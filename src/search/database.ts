import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  SearchDocument,
  SearchRoomCheckpoint,
} from "./types";

export const DEFAULT_SEARCH_DATABASE_NAME = "delima-message-search";
export const SEARCH_DATABASE_VERSION = 2;

export interface StoredSearchDocument extends SearchDocument {
  readonly sessionId: string;
  readonly normalizedBody: string;
  readonly normalizedAttachmentName: string;
  readonly normalizedUrl: string;
  readonly normalizedSenderId: string;
  readonly normalizedSenderDisplayName: string;
  readonly normalizedSenderName: string;
  readonly normalizedRoomName: string;
  readonly tokens: readonly string[];
  /** Monotonic-enough local write stamp used to reject stale hydration rows. */
  readonly indexedAt: number;
}

export interface StoredSearchCheckpoint extends SearchRoomCheckpoint {
  readonly sessionId: string;
}

interface SearchDatabaseSchema extends DBSchema {
  documents: {
    key: [string, string];
    value: StoredSearchDocument;
    indexes: {
      "by-session": string;
      "by-session-room": [string, string];
      "by-session-sender": [string, string];
      "by-session-timestamp": [string, number];
    };
  };
  checkpoints: {
    key: [string, string];
    value: StoredSearchCheckpoint;
    indexes: {
      "by-session": string;
    };
  };
}

export type SearchDatabase = IDBPDatabase<SearchDatabaseSchema>;

export async function openSearchDatabase(
  databaseName = DEFAULT_SEARCH_DATABASE_NAME,
): Promise<SearchDatabase> {
  if (typeof indexedDB === "undefined") {
    throw new SearchIndexUnavailableError();
  }

  return openDB<SearchDatabaseSchema>(
    databaseName,
    SEARCH_DATABASE_VERSION,
    {
      upgrade(database, oldVersion, _newVersion, transaction) {
        if (oldVersion < 1) {
          const documents = database.createObjectStore("documents", {
            keyPath: ["sessionId", "id"],
          });
          documents.createIndex("by-session", "sessionId");
          documents.createIndex("by-session-room", ["sessionId", "roomId"]);
          documents.createIndex("by-session-sender", [
            "sessionId",
            "senderId",
          ]);
          documents.createIndex("by-session-timestamp", [
            "sessionId",
            "timestamp",
          ]);

          const checkpoints = database.createObjectStore("checkpoints", {
            keyPath: ["sessionId", "roomId"],
          });
          checkpoints.createIndex("by-session", "sessionId");
        }

        if (oldVersion >= 1 && oldVersion < 2) {
          const documents = transaction.objectStore("documents");
          documents.createIndex("by-session-sender", [
            "sessionId",
            "senderId",
          ]);
          // Version-one indexes may contain decrypted history from accounts
          // that were already blocked in another Matrix client. The upgrade
          // cannot know that account-data state, so fail closed and let the
          // normal background backfill rebuild a privacy-filtered index.
          void documents.clear();
          void transaction.objectStore("checkpoints").clear();
        }
      },
    },
  );
}

export async function deleteSearchDatabase(
  databaseName = DEFAULT_SEARCH_DATABASE_NAME,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await deleteDB(databaseName);
}

export class SearchIndexUnavailableError extends Error {
  readonly name = "SearchIndexUnavailableError";

  constructor() {
    super("Local search storage is unavailable.");
  }
}
