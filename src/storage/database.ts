import {
  deleteDB,
  openDB,
  type IDBPDatabase,
  type IDBPTransaction,
} from "idb";
import { normalizeServerUrl } from "../domain/server-url";
import {
  DEFAULT_DELIMA_DATABASE_NAME,
  DELIMA_DATABASE_VERSION,
  type DraftRecord,
  type DelimaDatabaseSchema,
  type StoredSessionRecord,
} from "./schema";

export interface OpenDelimaDatabaseOptions {
  readonly databaseName?: string;
  readonly onBlocked?: () => void;
  readonly onTerminated?: () => void;
}

type LegacySessionRecord = Partial<StoredSessionRecord> & {
  readonly homeserverUrl?: unknown;
  readonly refreshToken?: unknown;
};

type LegacyDraftRecord = Partial<DraftRecord> & {
  readonly accountId?: unknown;
};

type DelimaUpgradeTransaction = IDBPTransaction<
  DelimaDatabaseSchema,
  ("sessions" | "drafts" | "conversations" | "timelines" | "metadata")[],
  "versionchange"
>;

function migrateSessionRecord(value: LegacySessionRecord): StoredSessionRecord | undefined {
  const serverInput =
    typeof value.serverUrl === "string"
      ? value.serverUrl
      : typeof value.homeserverUrl === "string"
        ? value.homeserverUrl
        : "";
  const normalizedServer = normalizeServerUrl(serverInput);
  if (
    !normalizedServer.ok ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.userId !== "string" ||
    !value.userId ||
    typeof value.accessToken !== "string" ||
    !value.accessToken
  ) {
    return undefined;
  }
  const createdAt =
    typeof value.createdAt === "number" && Number.isFinite(value.createdAt)
      ? value.createdAt
      : 0;
  const lastUsedAt =
    typeof value.lastUsedAt === "number" && Number.isFinite(value.lastUsedAt)
      ? value.lastUsedAt
      : createdAt;
  return {
    id: value.id,
    serverUrl: normalizedServer.url,
    userId: value.userId,
    deviceId:
      typeof value.deviceId === "string" ? value.deviceId : undefined,
    accessToken: value.accessToken,
    expiresAt:
      typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt)
        ? value.expiresAt
        : undefined,
    createdAt,
    lastUsedAt,
    schemaVersion: 1,
  };
}

function migrateSessions(
  transaction: DelimaUpgradeTransaction,
): void {
  const store = transaction.objectStore("sessions");
  void store.openCursor().then(function advance(cursor): Promise<void> | void {
    if (!cursor) return;
    const migrated = migrateSessionRecord(cursor.value as LegacySessionRecord);
    if (migrated) void cursor.update(migrated);
    else void cursor.delete();
    return cursor.continue().then(advance);
  });
}

function migrateDrafts(
  transaction: DelimaUpgradeTransaction,
): void {
  const store = transaction.objectStore("drafts");
  void store.openCursor().then(function advance(cursor): Promise<void> | void {
    if (!cursor) return;
    const value = cursor.value as LegacyDraftRecord;
    const sessionId =
      typeof value.sessionId === "string"
        ? value.sessionId
        : typeof value.accountId === "string"
          ? value.accountId
          : undefined;
    if (
      !sessionId ||
      typeof value.roomId !== "string" ||
      typeof value.text !== "string" ||
      typeof value.key !== "string"
    ) {
      void cursor.delete();
    } else {
      void cursor.update({
        key: value.key,
        sessionId,
        roomId: value.roomId,
        text: value.text,
        updatedAt:
          typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt)
            ? value.updatedAt
            : 0,
        schemaVersion: 1,
      });
    }
    return cursor.continue().then(advance);
  });
}

function migrateBlockedUserCachePolicy(
  transaction: DelimaUpgradeTransaction,
): void {
  // Older summaries have no reliable last-sender provenance and the upgrade
  // transaction cannot read Matrix account data. Clear only reconstructible
  // room caches so an account blocked in another client cannot flash from a
  // legacy plaintext row before the first sync. Sessions and drafts survive.
  void transaction.objectStore("conversations").clear();
  void transaction.objectStore("timelines").clear();
}

function ensureIndexes(
  database: IDBPDatabase<DelimaDatabaseSchema>,
  transaction: DelimaUpgradeTransaction,
): void {
  if (database.objectStoreNames.contains("sessions")) {
    const store = transaction.objectStore("sessions");
    if (!store.indexNames.contains("by-last-used")) {
      store.createIndex("by-last-used", "lastUsedAt");
    }
  }
  if (database.objectStoreNames.contains("drafts")) {
    const store = transaction.objectStore("drafts");
    if (!store.indexNames.contains("by-session")) {
      store.createIndex("by-session", "sessionId");
    }
    if (!store.indexNames.contains("by-updated-at")) {
      store.createIndex("by-updated-at", "updatedAt");
    }
  }
  if (database.objectStoreNames.contains("conversations")) {
    const store = transaction.objectStore("conversations");
    if (!store.indexNames.contains("by-session")) {
      store.createIndex("by-session", "sessionId");
    }
    if (!store.indexNames.contains("by-updated-at")) {
      store.createIndex("by-updated-at", "updatedAt");
    }
  }
  if (database.objectStoreNames.contains("timelines")) {
    const store = transaction.objectStore("timelines");
    if (!store.indexNames.contains("by-session")) {
      store.createIndex("by-session", "sessionId");
    }
    if (!store.indexNames.contains("by-updated-at")) {
      store.createIndex("by-updated-at", "updatedAt");
    }
  }
  if (database.objectStoreNames.contains("metadata")) {
    const store = transaction.objectStore("metadata");
    if (!store.indexNames.contains("by-updated-at")) {
      store.createIndex("by-updated-at", "updatedAt");
    }
  }
}

export async function openDelimaDatabase(
  options: OpenDelimaDatabaseOptions = {},
): Promise<IDBPDatabase<DelimaDatabaseSchema>> {
  if (typeof indexedDB === "undefined") {
    throw new DelimaDatabaseUnavailableError();
  }
  const databaseName = options.databaseName ?? DEFAULT_DELIMA_DATABASE_NAME;
  return openDB<DelimaDatabaseSchema>(databaseName, DELIMA_DATABASE_VERSION, {
    upgrade(database, oldVersion, _newVersion, transaction) {
      if (oldVersion < 1) {
        const sessions = database.createObjectStore("sessions", {
          keyPath: "id",
        });
        sessions.createIndex("by-last-used", "lastUsedAt");

        const drafts = database.createObjectStore("drafts", {
          keyPath: "key",
        });
        drafts.createIndex("by-session", "sessionId");
        drafts.createIndex("by-updated-at", "updatedAt");
      }
      if (oldVersion < 2) {
        const conversations = database.createObjectStore("conversations", {
          keyPath: "key",
        });
        conversations.createIndex("by-session", "sessionId");
        conversations.createIndex("by-updated-at", "updatedAt");

        const timelines = database.createObjectStore("timelines", {
          keyPath: "key",
        });
        timelines.createIndex("by-session", "sessionId");
        timelines.createIndex("by-updated-at", "updatedAt");
      }
      if (oldVersion < 3) {
        const metadata = database.createObjectStore("metadata", {
          keyPath: "key",
        });
        metadata.createIndex("by-updated-at", "updatedAt");
        migrateDrafts(transaction);
      }
      // Version 4 deliberately removes previously retained refresh tokens.
      if (oldVersion < 4) migrateSessions(transaction);
      // Version 7 introduces sender-aware privacy scrubbing. Legacy caches
      // cannot be classified safely without current account data. Its cache
      // reset also subsumes the encrypted-cache migrations from versions 5-6.
      if (oldVersion < 7) migrateBlockedUserCachePolicy(transaction);
      ensureIndexes(database, transaction);
    },
    blocked() {
      options.onBlocked?.();
    },
    blocking(_currentVersion, _blockedVersion, event) {
      // Closing is the safest response: another tab can finish its migration.
      (event.target as IDBDatabase | null)?.close();
    },
    terminated() {
      options.onTerminated?.();
    },
  });
}

export async function deleteDelimaStorageDatabase(
  databaseName = DEFAULT_DELIMA_DATABASE_NAME,
  onBlocked?: () => void,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await deleteDB(databaseName, { blocked: () => onBlocked?.() });
}

export class DelimaDatabaseUnavailableError extends Error {
  readonly name = "DelimaDatabaseUnavailableError";

  constructor() {
    super("Local storage is unavailable in this browser.");
  }
}
