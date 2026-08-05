import { describe, expect, it, vi } from "vitest";
import type { AppSession } from "../../src/domain/models";
import {
  loadMatrixEventContext,
  scanMatrixRoomHistoryPage,
  searchMatrixPublicRooms,
  searchMatrixRoomEvents,
  searchMatrixUsers,
} from "../../src/matrix/operations";
import type {
  MatrixSdkClient,
  MatrixSdkEvent,
  MatrixSdkRawEvent,
  MatrixSdkRoom,
  MatrixSdkTimeline,
} from "../../src/matrix/sdk-types";

const ROOM_ID = "!room:example.test";

function session(): AppSession & { readonly deviceId: string } {
  return {
    id: "session",
    serverUrl: "https://example.test",
    userId: "@me:example.test",
    deviceId: "DEVICE",
    accessToken: "secret",
    createdAt: 1,
    lastUsedAt: 1,
  };
}

function room(
  events: MatrixSdkEvent[] = [],
  overrides: Partial<MatrixSdkRoom> = {},
): MatrixSdkRoom {
  return {
    roomId: ROOM_ID,
    name: "Product",
    getMember: () => null,
    hasEncryptionStateEvent: () => false,
    getLiveTimeline: () => ({ getEvents: () => events }),
    findEventById: (eventId) =>
      events.find((event) => event.getId() === eventId),
    ...overrides,
  };
}

function mappedEvent(raw: MatrixSdkRawEvent): MatrixSdkEvent {
  const content = raw.content ?? {};
  return {
    status: null,
    getId: () => raw.event_id,
    getTxnId: () => undefined,
    getSender: () => raw.sender,
    getRoomId: () => raw.room_id,
    getTs: () => raw.origin_server_ts ?? 0,
    getType: () => raw.type ?? "",
    getWireType: () => raw.type ?? "",
    getContent: () => content,
    getOriginalContent: () => content,
    getUnsigned: () => raw.unsigned ?? {},
    getAssociatedId: () => raw.redacts,
    isEncrypted: () => raw.type === "m.room.encrypted",
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getClearContent: () => null,
  };
}

function client(
  testRoom: MatrixSdkRoom,
  overrides: Partial<MatrixSdkClient> = {},
): MatrixSdkClient {
  return {
    on: () => undefined,
    off: () => undefined,
    startClient: () => undefined,
    stopClient: () => undefined,
    getUserId: () => "@me:example.test",
    getRooms: () => [testRoom],
    getRoom: (roomId) => (roomId === testRoom.roomId ? testRoom : null),
    getEventMapper: () => mappedEvent,
    mxcUrlToHttp: (mxcUrl) =>
      `https://example.test/media/${encodeURIComponent(mxcUrl)}`,
    ...overrides,
  };
}

describe("Matrix search operations", () => {
  it("normalizes paginated server results, context, profiles, links, and filters", async () => {
    const search = vi.fn(async () => ({
      search_categories: {
        room_events: {
          count: 14,
          next_batch: "next-search",
          highlights: ["planning"],
          results: [
            {
              rank: 0.92,
              result: {
                event_id: "$result",
                room_id: ROOM_ID,
                sender: "@alice:example.test",
                origin_server_ts: 200,
                type: "m.room.message",
                content: {
                  msgtype: "m.text",
                  body: "Planning notes https://delima.example/docs.",
                },
              },
              context: {
                profile_info: {
                  "@alice:example.test": {
                    displayname: "Alice",
                    avatar_url: "mxc://example.test/alice",
                  },
                  "@bob:example.test": { displayname: "Bob" },
                },
                events_before: [
                  {
                    event_id: "$before",
                    room_id: ROOM_ID,
                    sender: "@bob:example.test",
                    origin_server_ts: 190,
                    type: "m.room.message",
                    content: { msgtype: "m.text", body: "Earlier context" },
                  },
                ],
                events_after: [],
              },
            },
          ],
        },
      },
    }));
    const testClient = client(room(), { search });

    const page = await searchMatrixRoomEvents(testClient, session(), {
      term: "planning",
      limit: 12,
      roomIds: [ROOM_ID, ROOM_ID],
      senderIds: ["@alice:example.test"],
      order: "rank",
      nextToken: "previous-search",
      after: 100,
      before: 300,
    });

    expect(page).toMatchObject({
      availability: "available",
      nextToken: "next-search",
      hasMore: true,
      total: 14,
      highlights: ["planning"],
    });
    expect(page.records).toEqual([
      expect.objectContaining({
        roomId: ROOM_ID,
        eventId: "$result",
        senderId: "@alice:example.test",
        senderName: "Alice",
        body: "Planning notes https://delima.example/docs.",
        kind: "link",
        linkUrl: "https://delima.example/docs",
        rank: 0.92,
        encrypted: false,
        context: {
          before: [
            expect.objectContaining({
              eventId: "$before",
              senderName: "Bob",
              body: "Earlier context",
            }),
          ],
          after: [],
        },
      }),
    ]);
    expect(page.records[0]?.senderAvatarUrl).toContain(
      encodeURIComponent("mxc://example.test/alice"),
    );
    expect(search).toHaveBeenCalledWith(
      {
        body: {
          search_categories: {
            room_events: expect.objectContaining({
              search_term: "planning",
              keys: ["content.body"],
              order_by: "rank",
              filter: {
                limit: 12,
                types: ["m.room.message"],
                rooms: [ROOM_ID],
                senders: ["@alice:example.test"],
              },
            }),
          },
        },
        next_batch: "previous-search",
      },
      undefined,
    );
  });

  it("filters ignored server-search results and surrounding context without losing pagination", async () => {
    const BLOCKED = "@blocked:example.test";
    const ALLOWED = "@allowed:example.test";
    const rawMessage = (
      eventId: string,
      sender: string,
      body: string,
      timestamp: number,
    ): MatrixSdkRawEvent => ({
      event_id: eventId,
      room_id: ROOM_ID,
      sender,
      origin_server_ts: timestamp,
      type: "m.room.message",
      content: { msgtype: "m.text", body },
    });
    const search = vi.fn(async () => ({
      search_categories: {
        room_events: {
          count: 8,
          next_batch: "next-page",
          results: [
            {
              result: rawMessage(
                "$blocked-result",
                BLOCKED,
                "Blocked search secret",
                300,
              ),
            },
            {
              result: rawMessage(
                "$allowed-result",
                ALLOWED,
                "Allowed search result",
                200,
              ),
              context: {
                events_before: [
                  rawMessage(
                    "$blocked-before",
                    BLOCKED,
                    "Blocked context secret",
                    150,
                  ),
                  rawMessage(
                    "$allowed-before",
                    ALLOWED,
                    "Allowed context",
                    175,
                  ),
                ],
                events_after: [
                  rawMessage(
                    "$blocked-after",
                    BLOCKED,
                    "Another blocked secret",
                    250,
                  ),
                ],
              },
            },
          ],
        },
      },
    }));
    const testClient = client(room(), {
      search,
      getIgnoredUsers: () => [BLOCKED],
    });

    const page = await searchMatrixRoomEvents(testClient, session(), {
      term: "search",
      roomIds: [ROOM_ID],
    });

    expect(page).toMatchObject({
      nextToken: "next-page",
      hasMore: true,
      total: 8,
    });
    expect(page.records).toEqual([
      expect.objectContaining({
        eventId: "$allowed-result",
        senderId: ALLOWED,
        context: {
          before: [
            expect.objectContaining({
              eventId: "$allowed-before",
              senderId: ALLOWED,
            }),
          ],
          after: [],
        },
      }),
    ]);
    expect(JSON.stringify(page.records)).not.toContain("Blocked");
  });

  it("treats missing or disabled server search as an unavailable provider", async () => {
    const withoutSearch = client(room(), {
      search: undefined,
    });
    await expect(
      searchMatrixRoomEvents(withoutSearch, session(), {
        term: "hello",
        roomIds: [ROOM_ID],
      }),
    ).resolves.toEqual({
      records: [],
      hasMore: false,
      highlights: [],
      availability: "unavailable",
    });

    const disabled = client(room(), {
      search: vi.fn(async () => {
        throw { errcode: "M_UNRECOGNIZED", httpStatus: 400 };
      }),
    });
    await expect(
      searchMatrixRoomEvents(disabled, session(), {
        term: "hello",
        roomIds: [ROOM_ID],
      }),
    ).resolves.toMatchObject({ availability: "unavailable" });
  });

  it("refuses an unscoped Synapse content search", async () => {
    const search = vi.fn(async () => ({
      search_categories: { room_events: { results: [] } },
    }));
    const testClient = client(room(), { search });

    await expect(
      searchMatrixRoomEvents(testClient, session(), {
        term: "possibly decrypted phrase",
        roomIds: [],
      }),
    ).resolves.toEqual({
      records: [],
      hasMore: false,
      highlights: [],
      availability: "available",
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("cancels an in-flight people-directory lookup without waiting for its response", async () => {
    let resolveDirectory!: (value: {
      readonly results: readonly {
        readonly user_id: string;
        readonly display_name?: string;
      }[];
    }) => void;
    const directoryResponse = new Promise<{
      readonly results: readonly {
        readonly user_id: string;
        readonly display_name?: string;
      }[];
    }>((resolve) => {
      resolveDirectory = resolve;
    });
    const searchUserDirectory = vi.fn(() => directoryResponse);
    const testClient = client(room(), { searchUserDirectory });
    const abortController = new AbortController();

    const pending = searchMatrixUsers(
      testClient,
      "alice",
      20,
      abortController.signal,
    );
    abortController.abort(new DOMException("superseded", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(searchUserDirectory).toHaveBeenCalledOnce();
    // Complete the SDK request as well; awaitWithAbort must keep observing it
    // after the caller has already moved on to a newer query.
    resolveDirectory({ results: [] });
  });

  it("omits ignored accounts from people-directory results", async () => {
    const BLOCKED = "@blocked:example.test";
    const searchUserDirectory = vi.fn(async () => ({
      results: [
        {
          user_id: BLOCKED,
          display_name: "Blocked Person",
          avatar_url: "mxc://example.test/blocked",
        },
        {
          user_id: "@allowed:example.test",
          display_name: "Allowed Person",
        },
      ],
    }));
    const testClient = client(room(), {
      searchUserDirectory,
      getIgnoredUsers: () => [BLOCKED],
    });

    await expect(searchMatrixUsers(testClient, "person", 20)).resolves.toEqual([
      {
        userId: "@allowed:example.test",
        displayName: "Allowed Person",
      },
    ]);
  });

  it("scans one history page, decrypts with bounded work, and reports missing keys", async () => {
    const clearById = new Map<
      string,
      { readonly type: string; readonly content: Record<string, unknown> }
    >();
    const mapEncrypted = (raw: MatrixSdkRawEvent): MatrixSdkEvent => {
      const eventId = raw.event_id ?? "";
      const encrypted = raw.type === "m.room.encrypted";
      return {
        ...mappedEvent(raw),
        getType: () => clearById.get(eventId)?.type ?? raw.type ?? "",
        getWireType: () => raw.type ?? "",
        getContent: () =>
          clearById.get(eventId)?.content ?? raw.content ?? {},
        getOriginalContent: () =>
          clearById.get(eventId)?.content ?? raw.content ?? {},
        isEncrypted: () => encrypted,
        isDecryptionFailure: () => eventId === "$missing",
        isRedacted: () => eventId === "$already-redacted",
        getClearContent: () => clearById.get(eventId)?.content ?? null,
      };
    };
    const rawEvents: MatrixSdkRawEvent[] = [
      {
        event_id: "$secure-link",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 300,
        type: "m.room.encrypted",
        content: { algorithm: "m.megolm.v1.aes-sha2" },
      },
      {
        event_id: "$file",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 200,
        type: "m.room.message",
        content: {
          msgtype: "m.file",
          body: "roadmap.pdf",
          url: "mxc://example.test/file",
          info: { mimetype: "application/pdf", size: 1234 },
        },
      },
      {
        event_id: "$missing",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 100,
        type: "m.room.encrypted",
        content: { algorithm: "m.megolm.v1.aes-sha2" },
      },
      {
        event_id: "$redaction",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 50,
        type: "m.room.redaction",
        redacts: "$removed",
        content: {},
      },
      {
        event_id: "$already-redacted",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 25,
        type: "m.room.message",
        content: { msgtype: "m.text", body: "Stale local plaintext" },
      },
    ];
    const createMessagesRequest = vi.fn(async () => ({
      start: "start",
      end: "older",
      chunk: rawEvents,
    }));
    const decryptEventIfNeeded = vi.fn(async (event: MatrixSdkEvent) => {
      if (event.getId() === "$missing") throw new Error("withheld");
      if (event.getId() === "$secure-link") {
        clearById.set("$secure-link", {
          type: "m.room.message",
          content: {
            msgtype: "m.text",
            body: "Secure notes https://delima.example/secure",
          },
        });
      }
    });
    const testClient = client(
      room([], { hasEncryptionStateEvent: () => true }),
      {
        getEventMapper: () => mapEncrypted,
        createMessagesRequest,
        decryptEventIfNeeded,
      },
    );

    const page = await scanMatrixRoomHistoryPage(testClient, session(), {
      roomId: ROOM_ID,
      fromToken: "start",
      limit: 75,
    });

    expect(createMessagesRequest).toHaveBeenCalledWith(
      ROOM_ID,
      "start",
      75,
      "b",
    );
    expect(decryptEventIfNeeded).toHaveBeenCalledTimes(2);
    expect(page).toMatchObject({
      roomId: ROOM_ID,
      nextToken: "older",
      hasMore: true,
      complete: false,
      scannedEventCount: 5,
      decryptionFailureCount: 1,
      redactedEventIds: ["$removed", "$already-redacted"],
    });
    expect(page.records).toEqual([
      expect.objectContaining({
        eventId: "$secure-link",
        kind: "link",
        encrypted: true,
      }),
      expect.objectContaining({
        eventId: "$file",
        kind: "file",
        attachmentName: "roadmap.pdf",
        attachmentMimeType: "application/pdf",
        attachmentSize: 1234,
      }),
    ]);
  });

  it("keeps blocked content out of old-history records while honoring redactions", async () => {
    const BLOCKED = "@blocked:example.test";
    const ALLOWED = "@allowed:example.test";
    const createMessagesRequest = vi.fn(async () => ({
      end: undefined,
      chunk: [
        {
          event_id: "$allowed-old",
          room_id: ROOM_ID,
          sender: ALLOWED,
          origin_server_ts: 100,
          type: "m.room.message",
          content: { msgtype: "m.text", body: "Allowed old history" },
        },
        {
          event_id: "$blocked-old",
          room_id: ROOM_ID,
          sender: BLOCKED,
          origin_server_ts: 90,
          type: "m.room.message",
          content: { msgtype: "m.text", body: "Blocked old secret" },
        },
        {
          event_id: "$blocked-edit",
          room_id: ROOM_ID,
          sender: BLOCKED,
          origin_server_ts: 110,
          type: "m.room.message",
          content: {
            msgtype: "m.text",
            body: "* Blocked edit",
            "m.new_content": { msgtype: "m.text", body: "Blocked edit" },
            "m.relates_to": {
              rel_type: "m.replace",
              event_id: "$allowed-old",
            },
          },
        },
        {
          event_id: "$blocked-redaction",
          room_id: ROOM_ID,
          sender: BLOCKED,
          origin_server_ts: 120,
          type: "m.room.redaction",
          redacts: "$allowed-old",
          content: {},
        },
      ] as MatrixSdkRawEvent[],
    }));
    const testClient = client(room(), {
      createMessagesRequest,
      getIgnoredUsers: () => [BLOCKED],
    });

    const page = await scanMatrixRoomHistoryPage(testClient, session(), {
      roomId: ROOM_ID,
    });

    expect(page).toMatchObject({
      complete: true,
      scannedEventCount: 4,
      redactedEventIds: ["$allowed-old"],
    });
    expect(page.records).toEqual([
      expect.objectContaining({
        eventId: "$allowed-old",
        senderId: ALLOWED,
        body: "Allowed old history",
      }),
    ]);
    expect(JSON.stringify(page.records)).not.toContain("Blocked");
  });

  it("honors cancellation without starting a history request", async () => {
    const createMessagesRequest = vi.fn(async () => ({
      chunk: [],
    }));
    const testClient = client(room(), { createMessagesRequest });
    const abortController = new AbortController();
    abortController.abort(
      new DOMException("superseded", "AbortError"),
    );

    await expect(
      scanMatrixRoomHistoryPage(testClient, session(), {
        roomId: ROOM_ID,
        signal: abortController.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(createMessagesRequest).not.toHaveBeenCalled();
  });

  it("stops a history scan when a homeserver repeats its pagination token", async () => {
    const testClient = client(room(), {
      createMessagesRequest: vi.fn(async () => ({
        end: "same-token",
        chunk: [
          {
            event_id: "$message",
            room_id: ROOM_ID,
            sender: "@alice:example.test",
            origin_server_ts: 100,
            type: "m.room.message",
            content: { msgtype: "m.text", body: "Still useful" },
          },
        ],
      })),
    });

    const page = await scanMatrixRoomHistoryPage(testClient, session(), {
      roomId: ROOM_ID,
      fromToken: "same-token",
    });

    expect(page).toMatchObject({
      complete: true,
      hasMore: false,
      scannedEventCount: 1,
    });
    expect(page).not.toHaveProperty("nextToken");
    expect(page.records).toHaveLength(1);
  });

  it("projects a cross-page edit under its target ID with the newer revision timestamp", async () => {
    const createMessagesRequest = vi.fn(
      async (_roomId: string, fromToken: string | null) =>
        fromToken === null
          ? {
              end: "older-page",
              chunk: [
                {
                  event_id: "$edit",
                  room_id: ROOM_ID,
                  sender: "@alice:example.test",
                  origin_server_ts: 200,
                  type: "m.room.message",
                  content: {
                    msgtype: "m.text",
                    body: "* Edited text",
                    "m.new_content": {
                      msgtype: "m.text",
                      body: "Edited text",
                    },
                    "m.relates_to": {
                      rel_type: "m.replace",
                      event_id: "$target",
                    },
                  },
                },
              ],
            }
          : {
              chunk: [
                {
                  event_id: "$target",
                  room_id: ROOM_ID,
                  sender: "@alice:example.test",
                  origin_server_ts: 100,
                  type: "m.room.message",
                  content: { msgtype: "m.text", body: "Original text" },
                },
              ],
            },
    );
    const testClient = client(room(), { createMessagesRequest });

    const revisionPage = await scanMatrixRoomHistoryPage(
      testClient,
      session(),
      { roomId: ROOM_ID },
    );
    const originalPage = await scanMatrixRoomHistoryPage(
      testClient,
      session(),
      { roomId: ROOM_ID, fromToken: revisionPage.nextToken },
    );

    expect(revisionPage.records).toEqual([
      expect.objectContaining({
        eventId: "$target",
        body: "Edited text",
        timestamp: 200,
      }),
    ]);
    expect(revisionPage.records).not.toEqual([
      expect.objectContaining({ eventId: "$edit" }),
    ]);
    expect(originalPage.records).toEqual([
      expect.objectContaining({
        eventId: "$target",
        body: "Original text",
        timestamp: 100,
      }),
    ]);

    // Backfill walks newest to oldest. A timestamp-monotonic target-ID upsert
    // therefore preserves the edit when the original arrives on a later page.
    const latestByTarget = new Map<string, (typeof revisionPage.records)[number]>();
    for (const record of [
      ...revisionPage.records,
      ...originalPage.records,
    ]) {
      const current = latestByTarget.get(record.eventId);
      if (!current || record.timestamp > current.timestamp) {
        latestByTarget.set(record.eventId, record);
      }
    }
    expect(latestByTarget.get("$target")?.body).toBe("Edited text");
  });

  it("loads and decrypts a bounded context window around a target event", async () => {
    let clearContent: Record<string, unknown> | null = null;
    const target: MatrixSdkEvent = {
      ...mappedEvent({
        event_id: "$target",
        room_id: ROOM_ID,
        sender: "@alice:example.test",
        origin_server_ts: 200,
        type: "m.room.encrypted",
        content: { algorithm: "m.megolm.v1.aes-sha2" },
      }),
      getType: () => (clearContent ? "m.room.message" : "m.room.encrypted"),
      getWireType: () => "m.room.encrypted",
      getContent: () =>
        clearContent ?? { algorithm: "m.megolm.v1.aes-sha2" },
      getOriginalContent: () =>
        clearContent ?? { algorithm: "m.megolm.v1.aes-sha2" },
      isEncrypted: () => true,
      getClearContent: () => clearContent,
    };
    const before = mappedEvent({
      event_id: "$before",
      room_id: ROOM_ID,
      sender: "@alice:example.test",
      origin_server_ts: 100,
      type: "m.room.message",
      content: { msgtype: "m.text", body: "Before" },
    });
    const contextTimeline: MatrixSdkTimeline = {
      getEvents: () => [before, target],
      getPaginationToken: (direction) =>
        direction === "b" ? "older-context" : null,
    };
    const timelineSet = { getTimelineForEvent: () => null };
    const testRoom = room([], {
      getUnfilteredTimelineSet: () => timelineSet,
    });
    const getEventTimeline = vi.fn(async () => contextTimeline);
    const testClient = client(testRoom, {
      getEventTimeline,
      decryptEventIfNeeded: vi.fn(async (event) => {
        if (event.getId() === "$target") {
          clearContent = { msgtype: "m.text", body: "Decrypted target" };
        }
      }),
    });

    const page = await loadMatrixEventContext(testClient, session(), {
      roomId: ROOM_ID,
      eventId: "$target",
      limit: 5,
    });

    expect(getEventTimeline).toHaveBeenCalledWith(timelineSet, "$target");
    expect(page.messages.map(({ eventId, body }) => ({ eventId, body }))).toEqual([
      { eventId: "$before", body: "Before" },
      { eventId: "$target", body: "Decrypted target" },
    ]);
    expect(page).toMatchObject({
      focusIndex: 1,
      beforeToken: "older-context",
      hasMoreBefore: true,
      hasMoreAfter: false,
    });
  });

  it("filters ignored context events and refuses to focus an ignored target", async () => {
    const BLOCKED = "@blocked:example.test";
    const ALLOWED = "@allowed:example.test";
    const before = mappedEvent({
      event_id: "$blocked-before",
      room_id: ROOM_ID,
      sender: BLOCKED,
      origin_server_ts: 100,
      type: "m.room.message",
      content: { msgtype: "m.text", body: "Blocked context secret" },
    });
    const target = mappedEvent({
      event_id: "$allowed-target",
      room_id: ROOM_ID,
      sender: ALLOWED,
      origin_server_ts: 200,
      type: "m.room.message",
      content: { msgtype: "m.text", body: "Allowed target" },
    });
    const after = mappedEvent({
      event_id: "$allowed-after",
      room_id: ROOM_ID,
      sender: ALLOWED,
      origin_server_ts: 300,
      type: "m.room.message",
      content: { msgtype: "m.text", body: "Allowed after" },
    });
    const contextTimeline: MatrixSdkTimeline = {
      getEvents: () => [before, target, after],
      getPaginationToken: () => null,
    };
    const testRoom = room([before, target, after], {
      getUnfilteredTimelineSet: () => ({
        getTimelineForEvent: () => contextTimeline,
      }),
    });
    const testClient = client(testRoom, {
      getIgnoredUsers: () => [BLOCKED],
    });

    const page = await loadMatrixEventContext(testClient, session(), {
      roomId: ROOM_ID,
      eventId: "$allowed-target",
      limit: 5,
    });
    expect(page.messages.map(({ eventId }) => eventId)).toEqual([
      "$allowed-target",
      "$allowed-after",
    ]);
    expect(page.focusIndex).toBe(0);

    await expect(
      loadMatrixEventContext(testClient, session(), {
        roomId: ROOM_ID,
        eventId: "$blocked-before",
        limit: 5,
      }),
    ).rejects.toMatchObject({ code: "event-not-found" });
  });

  it("normalizes public-room directory pagination and omits spaces", async () => {
    const publicRooms = vi.fn(async () => ({
      chunk: [
        {
          room_id: "!public:example.test",
          name: "Public product",
          topic: "Roadmaps",
          canonical_alias: "#product:example.test",
          avatar_url: "mxc://example.test/public",
          num_joined_members: 42,
        },
        {
          room_id: "!space:example.test",
          name: "A space",
          room_type: "m.space",
        },
      ],
      next_batch: "more-rooms",
      total_room_count_estimate: 500,
    }));
    const testClient = client(room(), { publicRooms });

    const page = await searchMatrixPublicRooms(testClient, {
      term: "product",
      limit: 10,
      nextToken: "room-page",
    });

    expect(publicRooms).toHaveBeenCalledWith({
      limit: 10,
      since: "room-page",
      filter: { generic_search_term: "product" },
    });
    expect(page).toMatchObject({
      nextToken: "more-rooms",
      hasMore: true,
      total: 500,
    });
    expect(page.rooms).toEqual([
      expect.objectContaining({
        roomId: "!public:example.test",
        name: "Public product",
        canonicalAlias: "#product:example.test",
        topic: "Roadmaps",
        memberCount: 42,
      }),
    ]);
  });
});
