import type { IDBPDatabase } from "idb";
import {
  filterBlockedConversation,
  filterBlockedTimeline,
  normalizeBlockedUserIds,
  parseBlockedUserIds,
  serializeBlockedUserIds,
} from "../domain/blocked-users";
import { deduplicateTimeline } from "../domain/messages";
import type {
  AppSession,
  Conversation,
  TimelineMessage,
} from "../domain/models";
import { normalizeServerUrl } from "../domain/server-url";
import {
  openDelimaDatabase,
  type OpenDelimaDatabaseOptions,
} from "./database";
import type {
  CachedTimelineRecord,
  DraftRecord,
  MetadataValue,
  DelimaDatabaseSchema,
  StoredSessionRecord,
} from "./schema";

function scopedKey(sessionId: string, secondaryId: string): string {
  if (!sessionId || !secondaryId) {
    throw new StorageOperationError("validation");
  }
  return JSON.stringify([sessionId, secondaryId]);
}

const BLOCKED_USERS_METADATA_PREFIX = "blocked-users:";

function blockedUsersMetadataKey(sessionId: string): string {
  return `${BLOCKED_USERS_METADATA_PREFIX}${sessionId}`;
}

function sessionFromRecord(record: StoredSessionRecord): AppSession {
  return {
    id: record.id,
    serverUrl: record.serverUrl,
    userId: record.userId,
    deviceId: record.deviceId,
    accessToken: record.accessToken,
    ...(record.oauth ? { oauth: record.oauth } : {}),
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
  };
}

function conversationForCache(
  conversation: Conversation,
  blockedUserIds: ReadonlySet<string> = new Set(),
): Conversation {
  const privacySafe = filterBlockedConversation(conversation, blockedUserIds, {
    conservativeCounts: true,
  });
  if (
    privacySafe.encryptionState === "unencrypted" ||
    privacySafe.lastMessagePreview === undefined
  ) {
    return privacySafe;
  }
  const safeConversation = { ...privacySafe };
  delete safeConversation.lastMessagePreview;
  return safeConversation;
}

function classifyStorageFailure(error: unknown): StorageFailureKind {
  if (error instanceof StorageOperationError) return error.kind;
  if (error instanceof DOMException) {
    if (error.name === "QuotaExceededError") return "quota";
    if (error.name === "InvalidStateError") return "unavailable";
  }
  return "failed";
}

export type StorageFailureKind =
  | "quota"
  | "unavailable"
  | "validation"
  | "closed"
  | "failed";

/** Deliberately excludes operation values, tokens, drafts, and message bodies. */
export class StorageOperationError extends Error {
  readonly name = "StorageOperationError";

  constructor(readonly kind: StorageFailureKind) {
    super(
      kind === "quota"
        ? "There is not enough local storage space."
        : kind === "unavailable"
          ? "Local storage is unavailable."
          : kind === "closed"
            ? "Local storage is closed."
            : kind === "validation"
              ? "The local data could not be saved."
              : "A local storage operation failed.",
    );
  }
}

export interface PutTimelineOptions {
  readonly nextBatchToken?: string;
  readonly updatedAt?: number;
  readonly maximumMessages?: number;
}

export const MAXIMUM_DRAFT_LENGTH = 100_000;

export interface PruneCacheOptions {
  /** Conversation and timeline records older than this time are removed. */
  readonly cacheBefore: number;
  /** Drafts are durable by default and removed only when explicitly requested. */
  readonly draftsBefore?: number;
}

export interface PruneCacheResult {
  readonly conversations: number;
  readonly timelines: number;
  readonly drafts: number;
}

export interface BlockedUserCacheScrubResult {
  readonly conversationsUpdated: number;
  readonly timelinesUpdated: number;
  readonly timelinesDeleted: number;
  readonly messagesRemoved: number;
}

export class DelimaStorage {
  #closed = false;

  constructor(readonly database: IDBPDatabase<DelimaDatabaseSchema>) {}

  private async perform<T>(operation: () => Promise<T>): Promise<T> {
    if (this.#closed) throw new StorageOperationError("closed");
    try {
      return await operation();
    } catch (error) {
      if (error instanceof StorageOperationError) throw error;
      throw new StorageOperationError(classifyStorageFailure(error));
    }
  }

  async saveSession(session: AppSession): Promise<void> {
    await this.perform(async () => {
      const server = normalizeServerUrl(session.serverUrl);
      if (
        !server.ok ||
        !session.id ||
        !session.userId ||
        !session.accessToken ||
        !Number.isFinite(session.createdAt) ||
        !Number.isFinite(session.lastUsedAt)
      ) {
        throw new StorageOperationError("validation");
      }
      const record: StoredSessionRecord = {
        id: session.id,
        serverUrl: server.url,
        userId: session.userId,
        ...(session.deviceId ? { deviceId: session.deviceId } : {}),
        accessToken: session.accessToken,
        ...(session.oauth ? { oauth: session.oauth } : {}),
        ...(session.expiresAt !== undefined ? { expiresAt: session.expiresAt } : {}),
        createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt,
        schemaVersion: 1,
      };
      await this.database.put("sessions", record);
    });
  }

  async getSession(sessionId: string): Promise<AppSession | undefined> {
    return this.perform(async () => {
      const record = await this.database.get("sessions", sessionId);
      if (!record) return undefined;
      return sessionFromRecord(record);
    });
  }

  async getLatestSession(): Promise<AppSession | undefined> {
    return this.perform(async () => {
      const records = await this.database.getAll("sessions");
      const latest = records.sort(
        (left, right) => right.lastUsedAt - left.lastUsedAt,
      )[0];
      if (!latest) return undefined;
      return sessionFromRecord(latest);
    });
  }

  /**
   * Removes one account's token, drafts, and cached content atomically. Other
   * account records and non-account preferences remain untouched.
   */
  async clearSession(sessionId: string): Promise<void> {
    await this.perform(async () => {
      if (!sessionId) throw new StorageOperationError("validation");
      const transaction = this.database.transaction(
        ["sessions", "drafts", "conversations", "timelines", "metadata"],
        "readwrite",
        { durability: "strict" },
      );
      const drafts = transaction.objectStore("drafts");
      const conversations = transaction.objectStore("conversations");
      const timelines = transaction.objectStore("timelines");
      const [draftKeys, conversationKeys, timelineKeys] = await Promise.all([
        drafts.index("by-session").getAllKeys(sessionId),
        conversations.index("by-session").getAllKeys(sessionId),
        timelines.index("by-session").getAllKeys(sessionId),
      ]);
      await Promise.all([
        transaction.objectStore("sessions").delete(sessionId),
        transaction
          .objectStore("metadata")
          .delete(blockedUsersMetadataKey(sessionId)),
        ...draftKeys.map((key) => drafts.delete(key)),
        ...conversationKeys.map((key) => conversations.delete(key)),
        ...timelineKeys.map((key) => timelines.delete(key)),
      ]);
      await transaction.done;
    });
  }

  async saveDraft(
    sessionId: string,
    roomId: string,
    text: string,
    updatedAt = Date.now(),
  ): Promise<void> {
    await this.perform(async () => {
      const key = scopedKey(sessionId, roomId);
      if (!Number.isFinite(updatedAt)) {
        throw new StorageOperationError("validation");
      }
      if (text.length > MAXIMUM_DRAFT_LENGTH) {
        throw new StorageOperationError("validation");
      }
      if (text.length === 0) {
        await this.database.delete("drafts", key);
        return;
      }
      await this.database.put("drafts", {
        key,
        sessionId,
        roomId,
        text,
        updatedAt,
        schemaVersion: 1,
      });
    });
  }

  async getDraft(sessionId: string, roomId: string): Promise<string> {
    return this.perform(async () => {
      const record = await this.database.get(
        "drafts",
        scopedKey(sessionId, roomId),
      );
      return record?.text ?? "";
    });
  }

  async getDrafts(sessionId: string): Promise<DraftRecord[]> {
    return this.perform(async () => {
      const records = await this.database.getAllFromIndex(
        "drafts",
        "by-session",
        sessionId,
      );
      return records.sort((left, right) => right.updatedAt - left.updatedAt);
    });
  }

  async deleteDraft(sessionId: string, roomId: string): Promise<void> {
    await this.perform(() =>
      this.database.delete("drafts", scopedKey(sessionId, roomId)),
    );
  }

  async putConversations(
    sessionId: string,
    conversations: readonly Conversation[],
    updatedAt = Date.now(),
  ): Promise<void> {
    await this.perform(async () => {
      if (!sessionId || !Number.isFinite(updatedAt)) {
        throw new StorageOperationError("validation");
      }
      const transaction = this.database.transaction(
        ["conversations", "timelines", "metadata"],
        "readwrite",
        { durability: "relaxed" },
      );
      const store = transaction.objectStore("conversations");
      const timelines = transaction.objectStore("timelines");
      const [previousKeys, blockedRecord] = await Promise.all([
        store.index("by-session").getAllKeys(sessionId),
        transaction
          .objectStore("metadata")
          .get(blockedUsersMetadataKey(sessionId)),
      ]);
      const blockedUserIds = parseBlockedUserIds(blockedRecord?.value);
      await Promise.all(previousKeys.map((key) => store.delete(key)));

      const unique = new Map(
        conversations.map((conversation) => [
          conversation.id,
          conversationForCache(conversation, blockedUserIds),
        ]),
      );
      await Promise.all(
        [
          ...[...unique.values()].map((conversation, position) =>
            store.put({
              key: scopedKey(sessionId, conversation.id),
              sessionId,
              roomId: conversation.id,
              conversation,
              position,
              updatedAt,
              schemaVersion: 1,
            }),
          ),
          ...[...unique.values()]
            .filter(
              ({ encryptionState }) => encryptionState !== "unencrypted",
            )
            .map(({ id }) => timelines.delete(scopedKey(sessionId, id))),
        ],
      );
      await transaction.done;
    });
  }

  async getConversations(sessionId: string): Promise<Conversation[]> {
    return this.perform(async () => {
      const transaction = this.database.transaction(
        ["conversations", "metadata"],
        "readwrite",
        { durability: "relaxed" },
      );
      const store = transaction.objectStore("conversations");
      const [records, blockedRecord] = await Promise.all([
        store.index("by-session").getAll(sessionId),
        transaction
          .objectStore("metadata")
          .get(blockedUsersMetadataKey(sessionId)),
      ]);
      const blockedUserIds = parseBlockedUserIds(blockedRecord?.value);
      // Scrub previews written by older Delima builds before returning any
      // cached encrypted-room metadata to the application.
      const safeRecords = records.map((record) => ({
        ...record,
        conversation: conversationForCache(
          record.conversation,
          blockedUserIds,
        ),
      }));
      await Promise.all(
        safeRecords
          .filter(
            (record, index) =>
              JSON.stringify(record.conversation) !==
              JSON.stringify(records[index]?.conversation),
          )
          .map((record) => store.put(record)),
      );
      await transaction.done;
      return safeRecords
        .sort((left, right) => left.position - right.position)
        .map(({ conversation }) => conversation);
    });
  }

  async putTimeline(
    sessionId: string,
    roomId: string,
    messages: readonly TimelineMessage[],
    options: PutTimelineOptions = {},
  ): Promise<void> {
    await this.perform(async () => {
      const key = scopedKey(sessionId, roomId);
      const maximumInput = options.maximumMessages ?? 250;
      const updatedAt = options.updatedAt ?? Date.now();
      if (
        !Number.isFinite(maximumInput) ||
        maximumInput < 1 ||
        !Number.isFinite(updatedAt) ||
        messages.some((message) => message.roomId !== roomId)
      ) {
        throw new StorageOperationError("validation");
      }
      const maximum = Math.floor(maximumInput);
      const transaction = this.database.transaction(
        ["conversations", "timelines", "metadata"],
        "readwrite",
        { durability: "relaxed" },
      );
      const [conversation, blockedRecord] = await Promise.all([
        transaction.objectStore("conversations").get(key),
        transaction
          .objectStore("metadata")
          .get(blockedUsersMetadataKey(sessionId)),
      ]);
      if (conversation?.conversation.encryptionState !== "unencrypted") {
        await transaction.objectStore("timelines").delete(key);
        await transaction.done;
        return;
      }
      const blockedUserIds = parseBlockedUserIds(blockedRecord?.value);
      const deduplicated = filterBlockedTimeline(
        deduplicateTimeline(messages).slice(-maximum),
        blockedUserIds,
      );
      if (messages.length > 0 && deduplicated.length === 0) {
        await transaction.objectStore("timelines").delete(key);
        await transaction.done;
        return;
      }
      await transaction.objectStore("timelines").put({
        key,
        sessionId,
        roomId,
        messages: deduplicated,
        nextBatchToken: options.nextBatchToken,
        updatedAt,
        schemaVersion: 1,
      });
      await transaction.done;
    });
  }

  async getTimeline(
    sessionId: string,
    roomId: string,
  ): Promise<CachedTimelineRecord | undefined> {
    return this.perform(async () => {
      const key = scopedKey(sessionId, roomId);
      const transaction = this.database.transaction(
        ["conversations", "timelines", "metadata"],
        "readwrite",
        { durability: "relaxed" },
      );
      const [conversation, blockedRecord] = await Promise.all([
        transaction.objectStore("conversations").get(key),
        transaction
          .objectStore("metadata")
          .get(blockedUsersMetadataKey(sessionId)),
      ]);
      if (conversation?.conversation.encryptionState !== "unencrypted") {
        await transaction.objectStore("timelines").delete(key);
        await transaction.done;
        return undefined;
      }
      const timeline = await transaction.objectStore("timelines").get(key);
      if (!timeline) {
        await transaction.done;
        return undefined;
      }
      const blockedUserIds = parseBlockedUserIds(blockedRecord?.value);
      const messages = filterBlockedTimeline(
        timeline.messages,
        blockedUserIds,
      );
      if (blockedUserIds.size > 0) {
        if (messages.length === 0) {
          await transaction.objectStore("timelines").delete(key);
        } else {
          await transaction.objectStore("timelines").put({
            ...timeline,
            messages,
          });
        }
      }
      await transaction.done;
      return messages.length > 0 || blockedUserIds.size === 0
        ? { ...timeline, messages }
        : undefined;
    });
  }

  async deleteTimeline(sessionId: string, roomId: string): Promise<void> {
    await this.perform(() =>
      this.database.delete("timelines", scopedKey(sessionId, roomId)),
    );
  }

  /**
   * Saves the account's current Matrix ignore list and atomically removes its
   * data from reconstructible Delima caches. Future reads and writes consult
   * the saved snapshot as a defense against stale async work reintroducing a
   * blocked sender before the controller can cancel it.
   */
  async scrubBlockedUsers(
    sessionId: string,
    userIds: Iterable<string>,
  ): Promise<BlockedUserCacheScrubResult> {
    return this.perform(async () => {
      if (!sessionId) throw new StorageOperationError("validation");
      const blockedUserIds = normalizeBlockedUserIds(userIds);
      const transaction = this.database.transaction(
        ["conversations", "timelines", "metadata"],
        "readwrite",
        { durability: "strict" },
      );
      const conversationStore = transaction.objectStore("conversations");
      const timelineStore = transaction.objectStore("timelines");
      const [conversations, timelines] = await Promise.all([
        conversationStore.index("by-session").getAll(sessionId),
        timelineStore.index("by-session").getAll(sessionId),
      ]);
      await transaction.objectStore("metadata").put({
        key: blockedUsersMetadataKey(sessionId),
        value: serializeBlockedUserIds(blockedUserIds),
        updatedAt: Date.now(),
      });

      let messagesRemoved = 0;
      const conversationUpdates: typeof conversations = [];
      const timelineUpdates: typeof timelines = [];
      const timelineDeletes: string[] = [];

      for (const record of conversations) {
        const conversation = conversationForCache(
          record.conversation,
          blockedUserIds,
        );
        if (JSON.stringify(conversation) === JSON.stringify(record.conversation)) {
          continue;
        }
        conversationUpdates.push({ ...record, conversation });
      }

      if (blockedUserIds.size > 0) {
        for (const record of timelines) {
          const messages = filterBlockedTimeline(
            record.messages,
            blockedUserIds,
          );
          messagesRemoved += record.messages.length - messages.length;
          if (messages.length === 0) {
            timelineDeletes.push(record.key);
          } else if (JSON.stringify(messages) !== JSON.stringify(record.messages)) {
            timelineUpdates.push({ ...record, messages });
          }
        }
      }
      await Promise.all([
        ...conversationUpdates.map((record) =>
          conversationStore.put(record),
        ),
        ...timelineUpdates.map((record) => timelineStore.put(record)),
        ...timelineDeletes.map((key) => timelineStore.delete(key)),
      ]);

      await transaction.done;
      return {
        conversationsUpdated: conversationUpdates.length,
        timelinesUpdated: timelineUpdates.length,
        timelinesDeleted: timelineDeletes.length,
        messagesRemoved,
      };
    });
  }

  async getCachedBlockedUserIds(sessionId: string): Promise<readonly string[]> {
    return this.perform(async () => {
      if (!sessionId) throw new StorageOperationError("validation");
      const record = await this.database.get(
        "metadata",
        blockedUsersMetadataKey(sessionId),
      );
      return [...parseBlockedUserIds(record?.value)].sort();
    });
  }

  async setMetadata(
    key: string,
    value: MetadataValue,
    updatedAt = Date.now(),
  ): Promise<void> {
    await this.perform(async () => {
      if (!key || !Number.isFinite(updatedAt)) {
        throw new StorageOperationError("validation");
      }
      await this.database.put("metadata", { key, value, updatedAt });
    });
  }

  async getMetadata(key: string): Promise<MetadataValue | undefined> {
    return this.perform(async () =>
      (await this.database.get("metadata", key))?.value,
    );
  }

  async pruneCache(options: PruneCacheOptions): Promise<PruneCacheResult> {
    return this.perform(async () => {
      if (
        !Number.isFinite(options.cacheBefore) ||
        (options.draftsBefore !== undefined &&
          !Number.isFinite(options.draftsBefore))
      ) {
        throw new StorageOperationError("validation");
      }
      const transaction = this.database.transaction(
        ["conversations", "timelines", "drafts"],
        "readwrite",
        { durability: "relaxed" },
      );
      const [conversationRecords, timelineRecords, draftRecords] =
        await Promise.all([
          transaction.objectStore("conversations").getAll(),
          transaction.objectStore("timelines").getAll(),
          transaction.objectStore("drafts").getAll(),
        ]);
      const oldConversations = conversationRecords.filter(
        ({ updatedAt }) => updatedAt < options.cacheBefore,
      );
      const oldTimelines = timelineRecords.filter(
        ({ updatedAt }) => updatedAt < options.cacheBefore,
      );
      const oldDrafts =
        options.draftsBefore === undefined
          ? []
          : draftRecords.filter(
              ({ updatedAt }) => updatedAt < options.draftsBefore!,
            );
      await Promise.all([
        ...oldConversations.map(({ key }) =>
          transaction.objectStore("conversations").delete(key),
        ),
        ...oldTimelines.map(({ key }) =>
          transaction.objectStore("timelines").delete(key),
        ),
        ...oldDrafts.map(({ key }) =>
          transaction.objectStore("drafts").delete(key),
        ),
      ]);
      await transaction.done;
      return {
        conversations: oldConversations.length,
        timelines: oldTimelines.length,
        drafts: oldDrafts.length,
      };
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.database.close();
  }
}

export async function openDelimaStorage(
  options: OpenDelimaDatabaseOptions = {},
): Promise<DelimaStorage> {
  return new DelimaStorage(await openDelimaDatabase(options));
}
