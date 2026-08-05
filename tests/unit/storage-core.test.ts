import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import type {
  AppSession,
  Conversation,
  TimelineMessage,
} from "../../src/domain";
import {
  DELIMA_DATABASE_VERSION,
  StorageOperationError,
  deleteDelimaStorageDatabase,
  openDelimaStorage,
  type DelimaStorage,
} from "../../src/storage";

const databaseNames: string[] = [];
const openStores: DelimaStorage[] = [];

function databaseName(label: string): string {
  const name = `delima-test-${label}-${crypto.randomUUID()}`;
  databaseNames.push(name);
  return name;
}

async function openStore(name: string): Promise<DelimaStorage> {
  const storage = await openDelimaStorage({ databaseName: name });
  openStores.push(storage);
  return storage;
}

afterEach(async () => {
  openStores.splice(0).forEach((storage) => storage.close());
  await Promise.all(
    databaseNames.splice(0).map((name) => deleteDelimaStorageDatabase(name)),
  );
});

function session(id: string, lastUsedAt = 20): AppSession {
  return {
    id,
    serverUrl: "https://matrix.example.org/client",
    userId: `@${id}:example.org`,
    deviceId: "DEVICE",
    accessToken: `sensitive-${id}`,
    expiresAt: 5_000,
    createdAt: 10,
    lastUsedAt,
  };
}

function conversation(id: string, name: string): Conversation {
  return {
    id,
    name,
    participantNames: [],
    membership: "joined",
    isEncrypted: false,
    encryptionState: "unencrypted",
    isMuted: false,
    lastActivityAt: 10,
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
  };
}

function message(eventId: string, timestamp: number): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId: "!room",
    senderId: "@alice:example.org",
    senderName: "Alice",
    timestamp,
    kind: "text",
    body: `body-${eventId}`,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
  };
}

describe("session and draft persistence", () => {
  it("normalizes and restores access-token sessions", async () => {
    const name = databaseName("sessions");
    const storage = await openStore(name);
    await storage.saveSession(session("one", 20));
    await storage.saveSession(session("two", 40));

    expect(await storage.getSession("one")).toMatchObject({
      serverUrl: "https://matrix.example.org",
      accessToken: "sensitive-one",
      expiresAt: 5_000,
    });
    expect((await storage.getLatestSession())?.id).toBe("two");
  });

  it("keeps one exact draft per session and conversation across reopen", async () => {
    const name = databaseName("drafts");
    const first = await openStore(name);
    await first.saveDraft("account-a", "!room", "  unfinished\nmessage  ", 10);
    await first.saveDraft("account-b", "!room", "other account", 20);
    first.close();

    const second = await openStore(name);
    expect(await second.getDraft("account-a", "!room")).toBe(
      "  unfinished\nmessage  ",
    );
    expect(await second.getDrafts("account-b")).toHaveLength(1);
    await second.saveDraft("account-a", "!room", "", 30);
    expect(await second.getDraft("account-a", "!room")).toBe("");
  });

  it("does not expose a rejected token in storage errors", async () => {
    const storage = await openStore(databaseName("safe-error"));
    const token = "DO-NOT-LOG-THIS-TOKEN";
    await expect(
      storage.saveSession({ ...session("bad"), id: "", accessToken: token }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof StorageOperationError && !error.message.includes(token),
    );
  });
});

describe("cached application data", () => {
  it("preserves conversation order and bounds deduplicated timelines", async () => {
    const storage = await openStore(databaseName("cache"));
    await storage.putConversations(
      "account",
      [conversation("!z", "Zulu"), conversation("!room", "Alpha")],
      100,
    );
    expect((await storage.getConversations("account")).map(({ id }) => id)).toEqual([
      "!z",
      "!room",
    ]);

    const one = message("$1", 1);
    await storage.putTimeline(
      "account",
      "!room",
      [one, { ...one, body: "latest duplicate" }, message("$2", 2), message("$3", 3)],
      { maximumMessages: 2, nextBatchToken: "page-token", updatedAt: 100 },
    );
    const timeline = await storage.getTimeline("account", "!room");
    expect(timeline?.messages.map(({ eventId }) => eventId)).toEqual(["$2", "$3"]);
    expect(timeline?.nextBatchToken).toBe("page-token");
  });

  it("omits encrypted message previews and can purge a secure timeline", async () => {
    const storage = await openStore(databaseName("secure-cache"));
    await storage.putTimeline(
      "account",
      "!secure",
      [{ ...message("$old-secure", 1), roomId: "!secure", body: "old plaintext" }],
    );
    await storage.putConversations("account", [
      {
        ...conversation("!secure", "Secure"),
        isEncrypted: true,
        encryptionState: "encrypted",
        lastMessagePreview: "decrypted message body",
      },
    ]);
    expect((await storage.getConversations("account"))[0]).not.toHaveProperty(
      "lastMessagePreview",
    );
    expect(await storage.getTimeline("account", "!secure")).toBeUndefined();

    // The explicit operation also lets the controller erase a stale record as
    // soon as a room is learned to be encrypted.
    await storage.putTimeline(
      "account",
      "!secure",
      [{ ...message("$secure", 1), roomId: "!secure", body: "plaintext" }],
    );
    await storage.deleteTimeline("account", "!secure");
    expect(await storage.getTimeline("account", "!secure")).toBeUndefined();

    const legacyConversation = {
      ...conversation("!legacy-secure", "Legacy secure"),
      isEncrypted: true,
      encryptionState: "encrypted" as const,
      lastMessagePreview: "legacy decrypted preview",
    };
    await storage.database.put("conversations", {
      key: JSON.stringify(["account", "!legacy-secure"]),
      sessionId: "account",
      roomId: "!legacy-secure",
      conversation: legacyConversation,
      position: 1,
      updatedAt: 1,
      schemaVersion: 1,
    });
    expect(
      (await storage.getConversations("account")).find(
        ({ id }) => id === "!legacy-secure",
      ),
    ).not.toHaveProperty("lastMessagePreview");
    expect(
      (
        await storage.database.get(
          "conversations",
          JSON.stringify(["account", "!legacy-secure"]),
        )
      )?.conversation,
    ).not.toHaveProperty("lastMessagePreview");
  });

  it("rejects plaintext caches while room encryption is unresolved", async () => {
    const storage = await openStore(databaseName("unknown-encryption-cache"));
    await storage.putConversations("account", [
      {
        ...conversation("!unknown", "Resolving security"),
        encryptionState: "unknown",
        lastMessagePreview: "must not persist",
      },
    ]);
    await storage.putTimeline(
      "account",
      "!unknown",
      [
        {
          ...message("$unknown", 1),
          roomId: "!unknown",
          body: "must not persist",
        },
      ],
    );

    expect((await storage.getConversations("account"))[0]).not.toHaveProperty(
      "lastMessagePreview",
    );
    expect(await storage.getTimeline("account", "!unknown")).toBeUndefined();
    expect(
      await storage.database.get(
        "timelines",
        JSON.stringify(["account", "!unknown"]),
      ),
    ).toBeUndefined();
  });

  it("persists blocked-user privacy state and scrubs stale cache writes", async () => {
    const storage = await openStore(databaseName("blocked-cache"));
    const blockedUserId = "@blocked:example.org";
    const allowedUserId = "@allowed:example.org";
    await storage.putConversations("account", [
      {
        ...conversation("!room", "Private room"),
        participantCount: 2,
        participantNames: ["Blocked"],
        participantPresence: [
          {
            userId: blockedUserId,
            name: "Blocked",
            state: "available",
          },
          {
            userId: allowedUserId,
            name: "Allowed",
            state: "away",
          },
        ],
        typingParticipants: [
          {
            userId: blockedUserId,
            name: "Blocked",
            state: "available",
          },
        ],
        blockedParticipantIds: [blockedUserId],
        avatarUrl: "mxc://example.org/blocked-avatar",
        lastMessageSenderId: blockedUserId,
        lastMessagePreview: "blocked preview",
        lastActivityAt: 500,
        unreadCount: 4,
        mentionCount: 1,
      },
    ]);
    await storage.putTimeline("account", "!room", [
      { ...message("$blocked", 1), senderId: blockedUserId },
      {
        ...message("$allowed", 2),
        senderId: allowedUserId,
        reactions: [
          {
            key: "👍",
            count: 2,
            senderIds: [blockedUserId, allowedUserId],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
        readBy: [
          { userId: blockedUserId, name: "Blocked" },
          { userId: allowedUserId, name: "Allowed" },
        ],
        reply: {
          targetEventId: "$blocked",
          state: "available",
          senderId: blockedUserId,
          senderName: "Blocked",
          preview: "blocked quote",
          canJumpToEvent: true,
        },
      },
    ]);
    await storage.putConversations("other-account", [
      conversation("!room", "Other account"),
    ]);
    await storage.putTimeline("other-account", "!room", [
      { ...message("$other", 1), senderId: blockedUserId },
    ]);

    await expect(
      storage.scrubBlockedUsers("account", [blockedUserId]),
    ).resolves.toMatchObject({
      conversationsUpdated: 1,
      messagesRemoved: 1,
    });
    expect(await storage.getCachedBlockedUserIds("account")).toEqual([
      blockedUserId,
    ]);

    const cachedConversation = (await storage.getConversations("account"))[0];
    expect(cachedConversation).toMatchObject({
      unreadCount: 0,
      mentionCount: 0,
      blockedParticipantIds: [blockedUserId],
      participantPresence: [
        expect.objectContaining({ userId: allowedUserId }),
      ],
    });
    expect(cachedConversation?.lastMessagePreview).toBeUndefined();
    expect(cachedConversation?.lastActivityAt).toBeUndefined();
    expect(cachedConversation?.avatarUrl).toBeUndefined();
    expect(cachedConversation?.typingParticipants).toBeUndefined();

    const cachedTimeline = await storage.getTimeline("account", "!room");
    expect(cachedTimeline?.messages).toHaveLength(1);
    expect(cachedTimeline?.messages[0]).toMatchObject({
      eventId: "$allowed",
      reactions: [{ count: 1, senderIds: [allowedUserId] }],
      readBy: [{ userId: allowedUserId }],
      reply: {
        state: "unavailable",
        preview: "Original message unavailable",
        canJumpToEvent: false,
      },
    });

    // A stale save that finishes after the scrub still consults the persisted
    // snapshot and cannot put the sender back into the cache.
    await storage.putTimeline("account", "!room", [
      { ...message("$late-blocked", 3), senderId: blockedUserId },
    ]);
    expect(await storage.getTimeline("account", "!room")).toBeUndefined();
    expect((await storage.getTimeline("other-account", "!room"))?.messages).toHaveLength(1);

    await expect(
      storage.scrubBlockedUsers("account", []),
    ).resolves.toMatchObject({ conversationsUpdated: 1 });
    expect(await storage.getCachedBlockedUserIds("account")).toEqual([]);

    const unblockedConversation = (await storage.getConversations("account"))[0];
    expect(unblockedConversation?.blockedParticipantIds).toBeUndefined();
    // Removed cache data is not reconstructed locally when the final user is
    // unblocked. Matrix may provide fresh data on a later authoritative sync.
    expect(unblockedConversation?.avatarUrl).toBeUndefined();
    expect(unblockedConversation?.lastMessagePreview).toBeUndefined();
    expect(unblockedConversation?.lastMessageSenderId).toBeUndefined();
    expect((await storage.getTimeline("other-account", "!room"))?.messages).toHaveLength(1);
  });

  it("prunes cache without deleting durable drafts by default", async () => {
    const storage = await openStore(databaseName("prune"));
    await storage.putConversations("account", [conversation("!old", "Old")], 10);
    await storage.putTimeline(
      "account",
      "!old",
      [{ ...message("$1", 1), roomId: "!old" }],
      { updatedAt: 10 },
    );
    await storage.saveDraft("account", "!old", "keep me", 10);
    expect(await storage.pruneCache({ cacheBefore: 20 })).toEqual({
      conversations: 1,
      timelines: 1,
      drafts: 0,
    });
    expect(await storage.getDraft("account", "!old")).toBe("keep me");
  });

  it("clears only the selected session and its account-scoped data", async () => {
    const storage = await openStore(databaseName("cleanup"));
    await storage.saveSession(session("a"));
    await storage.saveSession(session("b"));
    await storage.saveDraft("a", "!room", "draft a", 1);
    await storage.saveDraft("b", "!room", "draft b", 1);
    await storage.putConversations("a", [conversation("!room", "A")], 1);
    await storage.putConversations("b", [conversation("!room", "B")], 1);
    await storage.putTimeline("a", "!room", [message("$a", 1)], { updatedAt: 1 });
    await storage.putTimeline("b", "!room", [message("$b", 1)], { updatedAt: 1 });

    await storage.clearSession("a");
    expect(await storage.getSession("a")).toBeUndefined();
    expect(await storage.getDraft("a", "!room")).toBe("");
    expect(await storage.getConversations("a")).toEqual([]);
    expect(await storage.getTimeline("a", "!room")).toBeUndefined();
    expect(await storage.getSession("b")).toBeDefined();
    expect(await storage.getDraft("b", "!room")).toBe("draft b");
    expect(await storage.getConversations("b")).toHaveLength(1);
    expect(await storage.getTimeline("b", "!room")).toBeDefined();
  });
});

describe("database migrations", () => {
  it("migrates version-two session and draft records and creates metadata", async () => {
    const name = databaseName("migration");
    await createVersionTwoDatabase(name);

    const storage = await openStore(name);
    expect(storage.database.version).toBe(DELIMA_DATABASE_VERSION);
    expect(storage.database.objectStoreNames.contains("metadata")).toBe(true);
    expect(await storage.getSession("legacy")).toMatchObject({
      id: "legacy",
      serverUrl: "http://localhost:8008",
      expiresAt: 900,
    });
    expect(await storage.database.get("sessions", "legacy")).not.toHaveProperty(
      "refreshToken",
    );
    expect(await storage.getDraft("legacy", "!room")).toBe("legacy draft");
    expect(await storage.getTimeline("legacy", "!secure")).toBeUndefined();
    expect(await storage.getConversations("legacy")).toEqual([]);
  });

  it("clears reconstructible version-six caches during the privacy migration", async () => {
    const name = databaseName("blocked-cache-migration");
    await createVersionSixDatabase(name);

    const storage = await openStore(name);
    expect(storage.database.version).toBe(DELIMA_DATABASE_VERSION);
    expect(await storage.getSession("legacy")).toBeDefined();
    expect(await storage.getDraft("legacy", "!room")).toBe("keep draft");
    expect(await storage.getConversations("legacy")).toEqual([]);
    expect(await storage.getTimeline("legacy", "!room")).toBeUndefined();
  });
});

async function createVersionTwoDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const database = request.result;
      const sessions = database.createObjectStore("sessions", { keyPath: "id" });
      sessions.createIndex("by-last-used", "lastUsedAt");
      const drafts = database.createObjectStore("drafts", { keyPath: "key" });
      drafts.createIndex("by-session", "sessionId");
      drafts.createIndex("by-updated-at", "updatedAt");
      const conversations = database.createObjectStore("conversations", {
        keyPath: "key",
      });
      conversations.createIndex("by-session", "sessionId");
      conversations.createIndex("by-updated-at", "updatedAt");
      const timelines = database.createObjectStore("timelines", { keyPath: "key" });
      timelines.createIndex("by-session", "sessionId");
      timelines.createIndex("by-updated-at", "updatedAt");

      sessions.put({
        id: "legacy",
        homeserverUrl: "localhost:8008/path",
        userId: "@legacy:localhost",
        accessToken: "legacy-access",
        refreshToken: "legacy-refresh",
        expiresAt: 900,
        createdAt: 1,
        lastUsedAt: 2,
      });
      drafts.put({
        key: JSON.stringify(["legacy", "!room"]),
        accountId: "legacy",
        roomId: "!room",
        text: "legacy draft",
        updatedAt: 2,
      });
      conversations.put({
        key: JSON.stringify(["legacy", "!secure"]),
        sessionId: "legacy",
        roomId: "!secure",
        conversation: {
          ...conversation("!secure", "Legacy secure"),
          isEncrypted: false,
          encryptionState: undefined,
          lastMessagePreview: "decrypted legacy preview",
        },
        position: 0,
        updatedAt: 2,
        schemaVersion: 1,
      });
      timelines.put({
        key: JSON.stringify(["legacy", "!secure"]),
        sessionId: "legacy",
        roomId: "!secure",
        messages: [
          {
            ...message("$legacy-secure", 2),
            roomId: "!secure",
            body: "decrypted legacy body",
          },
        ],
        updatedAt: 2,
        schemaVersion: 1,
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
}

async function createVersionSixDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 6);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const database = request.result;
      const sessions = database.createObjectStore("sessions", { keyPath: "id" });
      sessions.createIndex("by-last-used", "lastUsedAt");
      const drafts = database.createObjectStore("drafts", { keyPath: "key" });
      drafts.createIndex("by-session", "sessionId");
      drafts.createIndex("by-updated-at", "updatedAt");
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
      const metadata = database.createObjectStore("metadata", {
        keyPath: "key",
      });
      metadata.createIndex("by-updated-at", "updatedAt");

      sessions.put(session("legacy"));
      drafts.put({
        key: JSON.stringify(["legacy", "!room"]),
        sessionId: "legacy",
        roomId: "!room",
        text: "keep draft",
        updatedAt: 1,
        schemaVersion: 1,
      });
      conversations.put({
        key: JSON.stringify(["legacy", "!room"]),
        sessionId: "legacy",
        roomId: "!room",
        conversation: {
          ...conversation("!room", "Legacy room"),
          lastMessagePreview: "legacy blocked preview",
        },
        position: 0,
        updatedAt: 1,
        schemaVersion: 1,
      });
      timelines.put({
        key: JSON.stringify(["legacy", "!room"]),
        sessionId: "legacy",
        roomId: "!room",
        messages: [message("$legacy", 1)],
        updatedAt: 1,
        schemaVersion: 1,
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
}
