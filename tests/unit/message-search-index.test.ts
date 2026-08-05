import { afterEach, describe, expect, it } from "vitest";
import {
  deleteSearchDatabase,
  openMessageSearchIndex,
  SEARCH_DATABASE_VERSION,
  type MessageSearchIndex,
  type SearchDocument,
} from "../../src/search";

const openIndexes: MessageSearchIndex[] = [];
const databaseNames = new Set<string>();

function uniqueDatabaseName(): string {
  const name = `delima-search-test-${crypto.randomUUID()}`;
  databaseNames.add(name);
  return name;
}

async function openMemoryIndex(sessionId = "session-a"): Promise<MessageSearchIndex> {
  const index = await openMessageSearchIndex({
    sessionId,
    persistence: "memory-only",
    yieldToMain: async () => undefined,
  });
  openIndexes.push(index);
  await index.ready();
  return index;
}

async function openPersistentIndex(
  sessionId: string,
  databaseName: string,
  batchSize = 50,
): Promise<MessageSearchIndex> {
  const index = await openMessageSearchIndex({
    sessionId,
    databaseName,
    persistence: "required",
    batchSize,
    yieldToMain: async () => undefined,
  });
  openIndexes.push(index);
  return index;
}

function document(
  overrides: Partial<SearchDocument> = {},
): SearchDocument {
  return {
    id: "event-1",
    eventId: "$event-1",
    roomId: "!room-a:delima.test",
    senderId: "@adam:delima.test",
    senderName: "Adam",
    roomName: "Product Planning",
    body: "Quarterly planning notes",
    timestamp: 1_700_000_000_000,
    kind: "message",
    encrypted: true,
    ...overrides,
  };
}

afterEach(async () => {
  for (const index of openIndexes.splice(0)) index.close();
  await Promise.all(
    [...databaseNames].map((databaseName) =>
      deleteSearchDatabase(databaseName),
    ),
  );
  databaseNames.clear();
});

describe("DelimaMessageSearchIndex", () => {
  it("ranks exact content highly and supports fast prefix matching", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments([
      document({
        id: "exact",
        body: "quarterly planning",
        timestamp: 1_600_000_000_000,
      }),
      document({
        id: "partial",
        body: "Planning for another quarterly customer update",
        timestamp: 1_800_000_000_000,
      }),
      document({
        id: "unrelated",
        body: "Lunch is ready",
        timestamp: 1_900_000_000_000,
      }),
    ]);

    const response = index.search({
      text: "quarterly planning",
      limit: 10,
    });

    expect(response.hits.map(({ document: hit }) => hit.id)).toEqual([
      "exact",
      "partial",
    ]);
    expect(response.hits[0]?.matchedFields).toContain("body");
    expect(response.hits[0]?.snippet.text).toBe("quarterly planning");
    expect(response.hits[0]?.snippet.highlights.length).toBeGreaterThan(0);
    expect(response.totalHits).toBe(2);
    expect(index.search("quart plan").totalHits).toBe(2);
  });

  it("filters by room, sender, dates, kind, and attachments", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments([
      document({
        id: "message",
        body: "launch update",
        timestamp: 100,
      }),
      document({
        id: "file",
        roomId: "!room-b:delima.test",
        roomName: "Engineering",
        senderId: "@jordan:delima.test",
        senderName: "Jordan",
        body: "launch design",
        timestamp: 200,
        kind: "file",
        attachmentName: "launch-plan.pdf",
        mimeType: "application/pdf",
      }),
      document({
        id: "link",
        roomId: "!room-b:delima.test",
        roomName: "Engineering",
        senderId: "@jordan:delima.test",
        senderName: "Jordan",
        body: "launch dashboard",
        timestamp: 300,
        kind: "link",
        url: "https://delima.test/launch",
      }),
    ]);

    expect(
      index.search({
        text: "launch",
        roomId: "!room-b:delima.test",
        senderId: "@jordan:delima.test",
        since: 150,
        until: 250,
        kind: "file",
        hasAttachment: true,
      }).hits.map(({ document: hit }) => hit.id),
    ).toEqual(["file"]);

    expect(
      index.search({
        text: "launch",
        roomId: ["!room-a:delima.test", "!room-b:delima.test"],
        kind: ["file", "link"],
        hasAttachment: false,
      }).hits.map(({ document: hit }) => hit.id),
    ).toEqual(["link"]);

    expect(
      index.search({
        text: "launch",
        excludedSenderIds: "@jordan:delima.test",
      }).hits.map(({ document: hit }) => hit.id),
    ).toEqual(["message"]);
  });

  it("filters historical senders by exact MXID or display-name text", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments([
      document({
        id: "departed-maya",
        senderId: "@departed:old.example",
        senderName: "Maya Chen",
        body: "Historical launch decision",
      }),
      document({
        id: "mxid-match",
        senderId: "@maya:delima.test",
        senderName: "Former contractor",
        body: "Historical launch follow-up",
      }),
      document({
        id: "other",
        senderId: "@other:delima.test",
        senderName: "Other Person",
        body: "Historical launch notes",
      }),
    ]);

    expect(
      index.search({ text: "historical", sender: "maya ch" }).hits.map(
        ({ document: hit }) => hit.id,
      ),
    ).toEqual(["departed-maya"]);
    expect(
      index.search({ text: "historical", sender: "maya" }).hits.map(
        ({ document: hit }) => hit.id,
      ),
    ).toEqual(["departed-maya"]);
    expect(
      index.search({
        text: "historical",
        sender: "@maya:delima.test",
      }).hits.map(({ document: hit }) => hit.id),
    ).toEqual(["mxid-match"]);
    expect(
      index.search({ text: "historical", sender: "@maya" }).totalHits,
    ).toBe(0);
  });

  it("replaces edit terms and removes redacted documents", async () => {
    const index = await openMemoryIndex();
    const inserted = await index.upsertDocuments([
      document({ id: "edited", body: "obsolete wording" }),
    ]);
    expect(inserted).toMatchObject({
      inserted: 1,
      updated: 0,
      indexedDocumentCount: 1,
    });

    const edited = await index.upsertDocuments([
      document({ id: "edited", body: "corrected wording" }),
    ]);
    expect(edited).toMatchObject({
      inserted: 0,
      updated: 1,
      indexedDocumentCount: 1,
    });
    expect(index.search("obsolete").totalHits).toBe(0);
    expect(index.search("corrected").hits[0]?.document.id).toBe("edited");

    const redacted = await index.redactDocument("edited");
    expect(redacted).toMatchObject({
      removed: 1,
      indexedDocumentCount: 0,
    });
    expect(index.search("corrected").totalHits).toBe(0);
  });

  it("does not let older originals overwrite newer edit projections", async () => {
    const databaseName = uniqueDatabaseName();
    const index = await openPersistentIndex("session-a", databaseName);
    await index.ready();
    await index.upsertDocuments([
      document({
        id: "$target",
        eventId: "$target",
        body: "newer corrected text",
        timestamp: 300,
      }),
    ]);

    const ignored = await index.upsertDocuments([
      document({
        id: "$target",
        eventId: "$target",
        body: "older original text",
        timestamp: 100,
      }),
    ]);
    expect(ignored).toMatchObject({ inserted: 0, updated: 0 });
    expect(index.search("corrected").totalHits).toBe(1);
    expect(index.search("original").totalHits).toBe(0);

    // A single history page can contain both projections in either order.
    await index.upsertDocuments([
      document({
        id: "$target",
        eventId: "$target",
        body: "newest edit text",
        timestamp: 400,
      }),
      document({
        id: "$target",
        eventId: "$target",
        body: "old page original",
        timestamp: 100,
      }),
    ]);
    expect(index.search("newest").totalHits).toBe(1);
    expect(index.search("old page").totalHits).toBe(0);
    index.close();

    const reopened = await openPersistentIndex("session-a", databaseName);
    await reopened.ready();
    expect(reopened.search("newest edit").totalHits).toBe(1);
    expect(reopened.search("original").totalHits).toBe(0);
  });

  it("searches emoji without treating punctuation-only input as match-all", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments([
      document({ id: "emoji", body: "Ship it 🚀 today" }),
      document({ id: "plain", body: "A routine update" }),
    ]);

    expect(index.search("🚀").hits.map(({ document: hit }) => hit.id)).toEqual([
      "emoji",
    ]);
    expect(index.search("!!!").totalHits).toBe(0);
  });

  it("persists plaintext documents and checkpoints across instances", async () => {
    const databaseName = uniqueDatabaseName();
    const first = await openPersistentIndex("session-a", databaseName);
    await first.ready();
    await first.upsertDocuments([
      document({ id: "persisted", body: "durable encrypted history" }),
    ]);
    await first.setRoomCheckpoint({
      roomId: "!room-a:delima.test",
      nextBatchToken: "pagination-token",
      oldestIndexedTimestamp: 1_600_000_000_000,
      scannedEventCount: 18,
      decryptionFailureCount: 2,
      complete: false,
    });
    first.close();

    const second = await openPersistentIndex("session-a", databaseName);
    await second.ready();

    expect(second.search("durable history").hits[0]?.document).toMatchObject({
      id: "persisted",
      encrypted: true,
      body: "durable encrypted history",
    });
    expect(
      await second.getRoomCheckpoint("!room-a:delima.test"),
    ).toMatchObject({
      nextBatchToken: "pagination-token",
      newestEventId: "$event-1",
      indexedDocumentCount: 1,
      scannedEventCount: 18,
      decryptionFailureCount: 2,
      complete: false,
    });
    expect(second.getStats()).toMatchObject({
      persistent: true,
      hydrationState: "ready",
      hydratedDocumentCount: 1,
      indexedDocumentCount: 1,
      hydrationProgress: 1,
    });
  });

  it("persists the newest event marker and reads marker-less checkpoints", async () => {
    const databaseName = uniqueDatabaseName();
    const first = await openPersistentIndex("session-a", databaseName);
    await first.ready();
    await first.upsertDocuments([
      document({ id: "older", eventId: "$older", timestamp: 100 }),
      document({ id: "newest", eventId: "$newest", timestamp: 300 }),
      document({
        id: "legacy-without-event",
        eventId: undefined,
        roomId: "!legacy:delima.test",
        roomName: "Legacy room",
        timestamp: 200,
      }),
    ]);
    await first.upsertDocuments([
      document({
        id: "backfilled-oldest",
        eventId: "$backfilled-oldest",
        timestamp: 50,
      }),
    ]);

    expect(
      await first.getRoomCheckpoint("!room-a:delima.test"),
    ).toMatchObject({
      newestIndexedTimestamp: 300,
      newestEventId: "$newest",
    });
    expect(
      (await first.getRoomCheckpoint("!legacy:delima.test"))?.newestEventId,
    ).toBeUndefined();
    first.close();

    const second = await openPersistentIndex("session-a", databaseName);
    await second.ready();
    expect(
      await second.getRoomCheckpoint("!room-a:delima.test"),
    ).toMatchObject({
      newestIndexedTimestamp: 300,
      newestEventId: "$newest",
    });
    expect(
      (await second.getRoomCheckpoint("!legacy:delima.test"))?.newestEventId,
    ).toBeUndefined();
  });

  it("isolates records and coverage by session in the same database", async () => {
    const databaseName = uniqueDatabaseName();
    const accountA = await openPersistentIndex("account-a", databaseName);
    const accountB = await openPersistentIndex("account-b", databaseName);
    await Promise.all([accountA.ready(), accountB.ready()]);
    await accountA.upsertDocuments([
      document({ id: "shared-id", body: "alpha private phrase" }),
    ]);
    await accountB.upsertDocuments([
      document({ id: "shared-id", body: "beta private phrase" }),
    ]);

    expect(accountA.search("alpha").totalHits).toBe(1);
    expect(accountA.search("beta").totalHits).toBe(0);
    expect(accountB.search("beta").totalHits).toBe(1);
    expect(accountB.search("alpha").totalHits).toBe(0);
    expect((await accountA.getCoverage()).indexedDocumentCount).toBe(1);
    expect((await accountB.getCoverage()).indexedDocumentCount).toBe(1);
  });

  it("tracks backfill coverage and removes a room in one scoped operation", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments([
      document({ id: "a-1" }),
      document({ id: "a-2", body: "another message", timestamp: 200 }),
      document({
        id: "b-1",
        roomId: "!room-b:delima.test",
        roomName: "Another room",
        body: "unrelated room content",
      }),
    ]);
    await index.setRoomCheckpoint({
      roomId: "!room-a:delima.test",
      nextBatchToken: null,
      oldestIndexedTimestamp: 100,
      complete: true,
    });

    const coverage = await index.getCoverage();
    expect(coverage).toMatchObject({
      indexedDocumentCount: 3,
      hydratedDocumentCount: 3,
      roomCount: 2,
      completedRoomCount: 1,
    });
    expect(
      coverage.rooms.find(({ roomId }) => roomId === "!room-a:delima.test"),
    ).toMatchObject({
      indexedDocumentCount: 2,
      complete: true,
    });

    const removed = await index.removeRoom("!room-a:delima.test");
    expect(removed).toMatchObject({
      removed: 2,
      indexedDocumentCount: 1,
    });
    expect(index.search("planning").totalHits).toBe(0);
    expect(await index.getRoomCheckpoint("!room-a:delima.test")).toBeUndefined();
  });

  it("removes one or many senders without affecting another session", async () => {
    const databaseName = uniqueDatabaseName();
    const accountA = await openPersistentIndex("account-a", databaseName);
    const accountB = await openPersistentIndex("account-b", databaseName);
    await Promise.all([accountA.ready(), accountB.ready()]);
    await accountA.upsertDocuments([
      document({ id: "blocked-a", senderId: "@blocked-a:delima.test" }),
      document({ id: "blocked-b", senderId: "@blocked-b:delima.test" }),
      document({ id: "allowed", senderId: "@allowed:delima.test" }),
    ]);
    await accountB.upsertDocuments([
      document({
        id: "blocked-a",
        senderId: "@blocked-a:delima.test",
        body: "other account remains",
      }),
    ]);

    expect(await accountA.removeSender("@blocked-a:delima.test")).toMatchObject({
      removed: 1,
      indexedDocumentCount: 2,
    });
    expect(
      await accountA.removeSenders([
        "@blocked-b:delima.test",
        "@blocked-b:delima.test",
      ]),
    ).toMatchObject({ removed: 1, indexedDocumentCount: 1 });
    expect(accountA.search({ excludedSenderIds: "@allowed:delima.test" })).toMatchObject({
      hits: [],
      totalHits: 0,
    });
    expect(accountB.search("other account").totalHits).toBe(1);

    accountA.close();
    const reopened = await openPersistentIndex("account-a", databaseName);
    await reopened.ready();
    expect(reopened.search("").hits.map(({ document: hit }) => hit.id)).toEqual([
      "allowed",
    ]);
    expect(
      (await reopened.getRoomCheckpoint("!room-a:delima.test"))
        ?.indexedDocumentCount,
    ).toBe(1);
  });

  it("wipes legacy plaintext search rows during the sender-index migration", async () => {
    const databaseName = uniqueDatabaseName();
    await createVersionOneSearchDatabase(databaseName);

    const index = await openPersistentIndex("legacy-session", databaseName);
    await index.ready();

    expect(index.getStats()).toMatchObject({
      indexedDocumentCount: 0,
      hydratedDocumentCount: 0,
    });
    expect(index.search("legacy blocked plaintext").totalHits).toBe(0);
    expect(await index.listRoomCheckpoints()).toEqual([]);
    const request = indexedDB.open(databaseName);
    await new Promise<void>((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        expect(request.result.version).toBe(SEARCH_DATABASE_VERSION);
        expect(
          request.result
            .transaction("documents")
            .objectStore("documents")
            .indexNames.contains("by-session-sender"),
        ).toBe(true);
        request.result.close();
        resolve();
      };
    });
  });

  it("hydrates progressively in bounded batches", async () => {
    const databaseName = uniqueDatabaseName();
    const writer = await openPersistentIndex("session-a", databaseName, 25);
    await writer.ready();
    await writer.upsertDocuments(
      Array.from({ length: 120 }, (_, index) =>
        document({
          id: `event-${index.toString().padStart(3, "0")}`,
          body: `historical message ${index}`,
          timestamp: index,
        }),
      ),
    );
    writer.close();

    let yields = 0;
    const reader = await openMessageSearchIndex({
      sessionId: "session-a",
      databaseName,
      persistence: "required",
      batchSize: 25,
      yieldToMain: async () => {
        yields += 1;
      },
    });
    openIndexes.push(reader);
    await reader.ready();

    expect(yields).toBeGreaterThanOrEqual(4);
    expect(reader.getStats()).toMatchObject({
      hydrationState: "ready",
      hydratedDocumentCount: 120,
      indexedDocumentCount: 120,
    });
    expect(reader.search("historical").totalHits).toBe(120);
  });

  it("keeps bulk indexing and selective search within a performance sanity bound", async () => {
    const index = await openMemoryIndex();
    const documents = Array.from({ length: 5_000 }, (_, value) =>
      document({
        id: `bulk-${value}`,
        body:
          value % 137 === 0
            ? `rare-search-token project update ${value}`
            : `ordinary project conversation ${value}`,
        timestamp: value,
      }),
    );

    const startedAt = performance.now();
    await index.upsertDocuments(documents);
    const indexingDuration = performance.now() - startedAt;
    const response = index.search("rare-search-token");

    expect(indexingDuration).toBeLessThan(5_000);
    expect(response.durationMs).toBeLessThan(1_000);
    expect(response.searchedDocumentCount).toBeLessThan(100);
    expect(response.totalHits).toBe(37);
  });

  it("paginates beyond 5,000 results without repeating or looping", async () => {
    const index = await openMemoryIndex();
    await index.upsertDocuments(
      Array.from({ length: 5_075 }, (_, value) =>
        document({
          id: `page-${value.toString().padStart(4, "0")}`,
          body: "common pagination term",
          timestamp: value,
        }),
      ),
    );

    const firstDeepPage = index.search({
      text: "common",
      offset: 5_000,
      limit: 25,
    });
    const secondDeepPage = index.search({
      text: "common",
      offset: 5_025,
      limit: 25,
    });
    const finalDeepPage = index.search({
      text: "common",
      offset: 5_050,
      limit: 25,
    });
    const exhaustedPage = index.search({
      text: "common",
      offset: 5_075,
      limit: 25,
    });
    const outOfRangePage = index.search({
      text: "common",
      offset: Number.POSITIVE_INFINITY,
      limit: 25,
    });

    expect(firstDeepPage.hasMore).toBe(true);
    expect(secondDeepPage.hasMore).toBe(true);
    expect(finalDeepPage.hasMore).toBe(false);
    expect(exhaustedPage).toMatchObject({ hits: [], hasMore: false });
    expect(outOfRangePage).toMatchObject({ hits: [], hasMore: false });
    expect(
      new Set([
        ...firstDeepPage.hits,
        ...secondDeepPage.hits,
        ...finalDeepPage.hits,
      ].map(({ document: hit }) => hit.id)).size,
    ).toBe(75);
  });
});

async function createVersionOneSearchDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const database = request.result;
      const documents = database.createObjectStore("documents", {
        keyPath: ["sessionId", "id"],
      });
      documents.createIndex("by-session", "sessionId");
      documents.createIndex("by-session-room", ["sessionId", "roomId"]);
      documents.createIndex("by-session-timestamp", [
        "sessionId",
        "timestamp",
      ]);
      const checkpoints = database.createObjectStore("checkpoints", {
        keyPath: ["sessionId", "roomId"],
      });
      checkpoints.createIndex("by-session", "sessionId");
      documents.put({
        ...document({
          id: "legacy-event",
          body: "legacy blocked plaintext",
          senderId: "@blocked:delima.test",
        }),
        sessionId: "legacy-session",
        normalizedBody: "legacy blocked plaintext",
        normalizedAttachmentName: "",
        normalizedUrl: "",
        normalizedSenderId: "blocked delima test",
        normalizedSenderDisplayName: "adam",
        normalizedSenderName: "adam",
        normalizedRoomName: "product planning",
        tokens: ["legacy", "blocked", "plaintext"],
        indexedAt: 1,
      });
      checkpoints.put({
        sessionId: "legacy-session",
        roomId: "!room-a:delima.test",
        indexedDocumentCount: 1,
        scannedEventCount: 1,
        decryptionFailureCount: 0,
        complete: true,
        updatedAt: 1,
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
}
