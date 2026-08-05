import { afterEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type {
  Conversation,
  TimelineMessage,
} from "@/src/domain/models";
import type {
  MatrixGateway,
  MatrixHistoryScanPage,
  MatrixSession,
} from "@/src/services/matrix-service";
import {
  openMessageSearchIndex,
  type MessageSearchIndex,
  type SearchIndexStats,
} from "@/src/search";
import type {
  GlobalSearchRequest,
  GlobalSearchResponseViewModel,
  GlobalSearchResultViewModel,
} from "@/src/ui/types";

const ROOM_ID = "!product:example.test";
const OTHER_ROOM_ID = "!operations:example.test";
const session: MatrixSession = {
  id: "search-controller-session",
  serverUrl: "https://example.test",
  userId: "@me:example.test",
  deviceId: "SEARCH",
  accessToken: "secret",
  createdAt: 1,
  lastUsedAt: 1,
};

interface ControllerInternals {
  lifecycle: number;
  session: MatrixSession | null;
  gateway: MatrixGateway | null;
  conversations: Conversation[];
  timelines: Map<string, TimelineMessage[]>;
  searchIndex: MessageSearchIndex | null;
  searchIndexStats: SearchIndexStats | null;
  searchBackfillStatus: {
    state: "idle" | "indexing" | "ready" | "partial" | "unavailable";
    totalRooms: number;
    completedRooms: number;
    failedRooms: number;
    skippedEncryptedRooms: number;
    scannedEvents: number;
    decryptionFailures: number;
  };
  globalSearch(request: GlobalSearchRequest): Promise<GlobalSearchResponseViewModel>;
  openGlobalSearchResult(result: GlobalSearchResultViewModel): Promise<void>;
  runSearchBackfill(signal: AbortSignal): Promise<void>;
}

function conversation(
  id: string,
  name: string,
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    name,
    participantNames: ["Alice"],
    participantCount: 3,
    participantPresence: [
      {
        userId: "@alice:example.test",
        name: "Alice Rivera",
        state: "available",
      },
    ],
    membership: "joined",
    isEncrypted: true,
    encryptionState: "encrypted",
    isMuted: false,
    lastActivityAt: Date.UTC(2025, 0, 2),
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

function message(
  eventId: string,
  body: string,
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    senderId: "@alice:example.test",
    senderName: "Alice Rivera",
    timestamp: Date.UTC(2021, 5, 14),
    kind: "text",
    body,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

function request(
  query: string,
  overrides: Partial<GlobalSearchRequest> = {},
): GlobalSearchRequest {
  return {
    query,
    scope: "all",
    filters: {},
    limit: 18,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function startView(messages: readonly TimelineMessage[]): void {
  useDelimaStore.getState().startWorkspace({
    profile: {
      displayName: "Me",
      accountAddress: session.userId,
    },
    conversations: [
      {
        id: ROOM_ID,
        name: "Product planning",
        kind: "group",
        participantNames: ["Alice Rivera", "Me"],
        updatedAt: Date.UTC(2025, 0, 2),
        isEncrypted: true,
      },
      {
        id: OTHER_ROOM_ID,
        name: "Operations",
        kind: "group",
        participantNames: ["Bob", "Me"],
        updatedAt: Date.UTC(2024, 0, 2),
      },
    ],
    conversationDetails: {
      [ROOM_ID]: {
        id: ROOM_ID,
        name: "Product planning",
        isEncrypted: true,
        participantPresence: [
          {
            userId: "@alice:example.test",
            name: "Alice Rivera",
            state: "available",
          },
        ],
        messages: messages.map((item) => ({
          id: item.id,
          senderId: item.senderId,
          senderName: item.senderName,
          body: item.body ?? "",
          timestamp: item.timestamp,
          ...(item.attachment ? { attachment: item.attachment } : {}),
        })),
      },
      [OTHER_ROOM_ID]: {
        id: OTHER_ROOM_ID,
        name: "Operations",
        messages: [],
      },
    },
    settings: {
      notifications: {
        supported: false,
        permission: "default",
        enabled: false,
      },
      security: {
        encryptedMessagingAvailable: true,
        deviceVerificationAvailable: true,
        secureHistoryRecoveryAvailable: true,
      },
    },
  });
}

afterEach(() => {
  useDelimaStore.getState().signOut("system");
});

describe("DelimaController unified search", () => {
  it("searches encrypted messages, files, people, rooms, filters, and cursors locally", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const files = message("$file", "Q2 roadmap", {
      kind: "file",
      timestamp: Date.UTC(2021, 5, 15),
      attachment: {
        kind: "file",
        name: "roadmap.pdf",
        mimeType: "application/pdf",
      },
    });
    const messages = [
      message("$one", "The encrypted launch roadmap is ready"),
      files,
      message("$two", "A second encrypted roadmap note", {
        timestamp: Date.UTC(2022, 0, 3),
      }),
    ];
    internal.session = session;
    internal.conversations = [
      conversation(ROOM_ID, "Product planning"),
      conversation(OTHER_ROOM_ID, "Operations", {
        participantNames: ["Bob"],
        participantPresence: [],
        isEncrypted: false,
        encryptionState: "unencrypted",
      }),
    ];
    internal.timelines.set(ROOM_ID, messages);
    startView(messages);

    const index = await openMessageSearchIndex({
      sessionId: session.id,
      persistence: "memory-only",
    });
    internal.searchIndex = index;
    await index.upsertDocuments(
      [
        ...messages.map((item) => ({
          id: item.eventId!,
          eventId: item.eventId,
          roomId: ROOM_ID,
          senderId: item.senderId,
          senderName: item.senderName,
          roomName: "Product planning",
          body: item.body ?? "",
          timestamp: item.timestamp,
          kind: item.attachment ? ("file" as const) : ("message" as const),
          ...(item.attachment
            ? { attachmentName: item.attachment.name }
            : {}),
          ...(item.attachment
            ? { mimeType: item.attachment.mimeType }
            : {}),
          encrypted: true,
        })),
        {
          id: "$departed",
          eventId: "$departed",
          roomId: ROOM_ID,
          senderId: "@former:example.test",
          senderName: "Former Member",
          roomName: "Product planning",
          body: "The legacy handoff is complete",
          timestamp: Date.UTC(2020, 0, 2),
          kind: "message" as const,
          encrypted: true,
        },
      ],
    );
    internal.searchIndexStats = index.getStats();
    internal.searchBackfillStatus = {
      state: "ready",
      totalRooms: 2,
      completedRooms: 2,
      failedRooms: 0,
      skippedEncryptedRooms: 0,
      scannedEvents: 3,
      decryptionFailures: 0,
    };

    const all = await internal.globalSearch(request("roadmap"));
    expect(all.results.some((result) => result.messageId === "$one")).toBe(true);
    expect(all.indexStatus).toMatchObject({ state: "ready" });
    expect(all.incomplete).toBeUndefined();

    const filtered = await internal.globalSearch(
      request(
        'roadmap from:"Alice Rivera" in:"Product planning" after:2021-01-01 before:2021-12-31 has:file',
        { scope: "files" },
      ),
    );
    expect(filtered.results).toEqual([
      expect.objectContaining({
        kind: "file",
        title: "roadmap.pdf",
        messageId: "$file",
      }),
    ]);

    const departedSender = await internal.globalSearch(
      request('handoff from:"Former Member"', {
        scope: "messages",
        limit: 10,
      }),
    );
    expect(departedSender.results).toContainEqual(
      expect.objectContaining({ messageId: "$departed" }),
    );
    const exactDepartedSender = await internal.globalSearch(
      request("handoff from:@former:example.test", {
        scope: "messages",
        limit: 10,
      }),
    );
    expect(exactDepartedSender.results).toContainEqual(
      expect.objectContaining({ messageId: "$departed" }),
    );

    const people = await internal.globalSearch(
      request("Alice", { scope: "people", limit: 10 }),
    );
    expect(people.results).toContainEqual(
      expect.objectContaining({
        kind: "person",
        userId: "@alice:example.test",
      }),
    );

    const rooms = await internal.globalSearch(
      request("Operations", { scope: "conversations", limit: 10 }),
    );
    expect(rooms.results[0]).toMatchObject({
      kind: "conversation",
      conversationId: OTHER_ROOM_ID,
    });

    const firstPage = await internal.globalSearch(
      request("roadmap", { scope: "messages", limit: 1 }),
    );
    expect(firstPage.results).toHaveLength(1);
    expect(firstPage.nextCursor).toBeTruthy();
    const secondPage = await internal.globalSearch(
      request("roadmap", {
        scope: "messages",
        limit: 1,
        cursor: firstPage.nextCursor,
      }),
    );
    expect(secondPage.results).toHaveLength(1);
    expect(secondPage.results[0]?.messageId).not.toBe(
      firstPage.results[0]?.messageId,
    );

    index.close();
  });

  it("loads bounded context before focusing a historical result", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.session = session;
    internal.conversations = [conversation(ROOM_ID, "Product planning")];
    internal.timelines.set(ROOM_ID, []);
    startView([]);
    const historic = message("$historic", "A message from years ago");
    const loadEventContext = vi.fn(async () => ({
      roomId: ROOM_ID,
      eventId: "$historic",
      messages: [historic],
      focusIndex: 0,
      hasMoreBefore: true,
      hasMoreAfter: true,
    }));
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      loadEventContext,
      hydrateRoomMembers: vi.fn(async () => undefined),
      getTimeline: vi.fn(() => [historic]),
    } as unknown as MatrixGateway;

    await internal.openGlobalSearchResult({
      id: `message:${ROOM_ID}:$historic`,
      kind: "message",
      title: "Alice Rivera",
      conversationId: ROOM_ID,
      messageId: "$historic",
    });

    expect(loadEventContext).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      eventId: "$historic",
      limit: 24,
    });
    expect(useDelimaStore.getState().view).toMatchObject({
      mode: "app",
      activeConversationId: ROOM_ID,
      activeConversation: {
        focusMessageId: "$historic",
      },
    });
  });

  it("backfills pages recent-first, removes redactions, and persists coverage", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const index = await openMessageSearchIndex({
      sessionId: "backfill-session",
      persistence: "memory-only",
    });
    await index.upsertDocuments([
      {
        id: "$gone",
        eventId: "$gone",
        roomId: ROOM_ID,
        senderId: "@alice:example.test",
        senderName: "Alice Rivera",
        roomName: "Product planning",
        body: "This stale searchable event must disappear",
        timestamp: 50,
        kind: "message",
        encrypted: true,
      },
    ]);
    const pages: MatrixHistoryScanPage[] = [
      {
        roomId: ROOM_ID,
        records: [
          {
            roomId: ROOM_ID,
            eventId: "$recent",
            senderId: "@alice:example.test",
            senderName: "Alice Rivera",
            body: "Recent encrypted archive",
            timestamp: 200,
            kind: "message",
            source: "history",
            encrypted: true,
          },
        ],
        nextToken: "older",
        hasMore: true,
        complete: false,
        scannedEventCount: 2,
        decryptionFailureCount: 0,
        redactedEventIds: ["$gone"],
      },
      {
        roomId: ROOM_ID,
        records: [
          {
            roomId: ROOM_ID,
            eventId: "$old",
            senderId: "@alice:example.test",
            senderName: "Alice Rivera",
            body: "Old encrypted archive",
            timestamp: 100,
            kind: "message",
            source: "history",
            encrypted: true,
          },
        ],
        hasMore: false,
        complete: true,
        scannedEventCount: 1,
        decryptionFailureCount: 0,
        redactedEventIds: [],
      },
    ];
    const scanRoomHistoryPage = vi
      .fn()
      .mockResolvedValueOnce(pages[0])
      .mockResolvedValueOnce(pages[1]);
    internal.session = { ...session, id: "backfill-session" };
    internal.searchIndex = index;
    internal.conversations = [conversation(ROOM_ID, "Product planning")];
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      cryptoState: "ready",
      scanRoomHistoryPage,
    } as unknown as MatrixGateway;

    await internal.runSearchBackfill(new AbortController().signal);

    expect(scanRoomHistoryPage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ roomId: ROOM_ID, limit: 100 }),
    );
    expect(scanRoomHistoryPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ roomId: ROOM_ID, fromToken: "older" }),
    );
    expect(index.search("encrypted archive").hits).toHaveLength(2);
    expect(index.search("stale searchable").hits).toHaveLength(0);
    await expect(index.getRoomCheckpoint(ROOM_ID)).resolves.toMatchObject({
      complete: true,
      scannedEventCount: 3,
      decryptionFailureCount: 0,
    });
    expect(internal.searchBackfillStatus).toMatchObject({
      state: "ready",
      completedRooms: 1,
      scannedEvents: 3,
    });

    index.close();
  });

  it("round-robins history pages so huge rooms cannot starve recent coverage elsewhere", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const fairSession = { ...session, id: "fair-backfill-session" };
    const index = await openMessageSearchIndex({
      sessionId: fairSession.id,
      persistence: "memory-only",
    });
    const rooms = Array.from({ length: 4 }, (_, roomIndex) =>
      conversation(
        `!room-${roomIndex + 1}:example.test`,
        `Room ${roomIndex + 1}`,
        {
          isEncrypted: false,
          encryptionState: "unencrypted",
          lastActivityAt: 4_000 - roomIndex,
        },
      ),
    );
    const callOrder: string[] = [];
    const scanRoomHistoryPage = vi.fn(
      async ({
        roomId,
        fromToken,
      }: {
        roomId: string;
        fromToken?: string;
      }): Promise<MatrixHistoryScanPage> => {
        callOrder.push(`${roomId}:${fromToken ?? "recent"}`);
        const longRoom = roomId !== rooms[3]?.id;
        if (longRoom && !fromToken) {
          return {
            roomId,
            records: [],
            nextToken: `older:${roomId}`,
            hasMore: true,
            complete: false,
            scannedEventCount: 1,
            decryptionFailureCount: 0,
            redactedEventIds: [],
          };
        }
        return {
          roomId,
          records: [],
          hasMore: false,
          complete: true,
          scannedEventCount: 1,
          decryptionFailureCount: 0,
          redactedEventIds: [],
        };
      },
    );
    internal.session = fairSession;
    internal.searchIndex = index;
    internal.conversations = rooms;
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      cryptoState: "ready",
      scanRoomHistoryPage,
    } as unknown as MatrixGateway;

    await internal.runSearchBackfill(new AbortController().signal);

    const fourthRoomCall = callOrder.indexOf(`${rooms[3]?.id}:recent`);
    expect(fourthRoomCall).toBeGreaterThanOrEqual(0);
    for (const room of rooms.slice(0, 3)) {
      expect(fourthRoomCall).toBeLessThan(
        callOrder.indexOf(`${room.id}:older:${room.id}`),
      );
    }
    expect(internal.searchBackfillStatus).toMatchObject({
      state: "ready",
      completedRooms: 4,
    });
    index.close();
  });

  it("uses an event marker instead of timestamps at the catch-up boundary", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const markerSession = { ...session, id: "event-marker-session" };
    const index = await openMessageSearchIndex({
      sessionId: markerSession.id,
      persistence: "memory-only",
    });
    await index.upsertDocuments([
      {
        id: "$anchor",
        eventId: "$anchor",
        roomId: ROOM_ID,
        senderId: "@alice:example.test",
        senderName: "Alice",
        roomName: "Product planning",
        body: "Previously indexed anchor",
        timestamp: 1_000,
        kind: "message",
        encrypted: true,
      },
    ]);
    await index.setRoomCheckpoint({
      roomId: ROOM_ID,
      nextBatchToken: null,
      complete: true,
    });
    const scanRoomHistoryPage = vi
      .fn()
      .mockResolvedValueOnce({
        roomId: ROOM_ID,
        records: [
          {
            roomId: ROOM_ID,
            eventId: "$backdated-new",
            senderId: "@alice:example.test",
            senderName: "Alice",
            body: "A newly arrived event with an older sender clock",
            timestamp: 500,
            kind: "message",
            source: "history",
            encrypted: true,
          },
        ],
        nextToken: "find-anchor",
        hasMore: true,
        complete: false,
        scannedEventCount: 1,
        decryptionFailureCount: 0,
        redactedEventIds: [],
      })
      .mockResolvedValueOnce({
        roomId: ROOM_ID,
        records: [
          {
            roomId: ROOM_ID,
            eventId: "$anchor",
            senderId: "@alice:example.test",
            senderName: "Alice",
            body: "Previously indexed anchor",
            timestamp: 1_000,
            kind: "message",
            source: "history",
            encrypted: true,
          },
        ],
        nextToken: "older-than-anchor",
        hasMore: true,
        complete: false,
        scannedEventCount: 1,
        decryptionFailureCount: 0,
        redactedEventIds: [],
      });
    internal.session = markerSession;
    internal.searchIndex = index;
    internal.conversations = [conversation(ROOM_ID, "Product planning")];
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      cryptoState: "ready",
      scanRoomHistoryPage,
    } as unknown as MatrixGateway;

    await internal.runSearchBackfill(new AbortController().signal);

    expect(scanRoomHistoryPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ fromToken: "find-anchor" }),
    );
    expect(index.search("newly arrived").hits).toHaveLength(1);
    expect(internal.searchBackfillStatus.state).toBe("ready");
    index.close();
  });

  it("sends server search only to explicitly unencrypted rooms", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const index = await openMessageSearchIndex({
      sessionId: session.id,
      persistence: "memory-only",
    });
    const searchRoomEvents = vi.fn(async () => ({
      records: [],
      hasMore: false,
      highlights: [],
      availability: "available" as const,
    }));
    internal.session = session;
    internal.searchIndex = index;
    internal.conversations = [
      conversation(ROOM_ID, "Encrypted product"),
      conversation(OTHER_ROOM_ID, "Plain operations", {
        isEncrypted: false,
        encryptionState: "unencrypted",
      }),
    ];
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      searchRoomEvents,
    } as unknown as MatrixGateway;
    startView([]);

    await internal.globalSearch(
      request("incident phrase", { scope: "messages", limit: 10 }),
    );

    expect(searchRoomEvents).toHaveBeenCalledWith(
      expect.objectContaining({ roomIds: [OTHER_ROOM_ID] }),
    );

    internal.conversations = [
      conversation(ROOM_ID, "Encrypted product"),
      conversation(OTHER_ROOM_ID, "Unknown operations", {
        isEncrypted: false,
        encryptionState: "unknown",
      }),
    ];
    await internal.globalSearch(
      request("another phrase", { scope: "messages", limit: 10 }),
    );
    expect(searchRoomEvents).toHaveBeenCalledTimes(1);
    index.close();
  });

  it("keeps exhausted provider state in cursors instead of restarting pages", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const index = await openMessageSearchIndex({
      sessionId: session.id,
      persistence: "memory-only",
    });
    const documents = Array.from({ length: 5 }, (_, documentIndex) => ({
      id: `$page-${documentIndex}`,
      eventId: `$page-${documentIndex}`,
      roomId: OTHER_ROOM_ID,
      senderId: "@bob:example.test",
      senderName: "Bob",
      roomName: "Operations",
      body: `pagination needle ${documentIndex}`,
      timestamp: 100 - documentIndex,
      kind: "message" as const,
      encrypted: false,
    }));
    await index.upsertDocuments(documents);
    const searchRoomEvents = vi.fn(async () => ({
      records: [],
      hasMore: false,
      highlights: [],
      availability: "available" as const,
    }));
    internal.session = session;
    internal.searchIndex = index;
    internal.conversations = [
      conversation(OTHER_ROOM_ID, "Operations", {
        isEncrypted: false,
        encryptionState: "unencrypted",
      }),
    ];
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      searchRoomEvents,
    } as unknown as MatrixGateway;
    startView([]);

    const first = await internal.globalSearch(
      request("pagination needle", { scope: "messages", limit: 4 }),
    );
    expect(first.results).toHaveLength(3);
    expect(first.nextCursor).toBeTruthy();
    const second = await internal.globalSearch(
      request("pagination needle", {
        scope: "messages",
        limit: 4,
        cursor: first.nextCursor,
      }),
    );

    expect(second.results.map(({ messageId }) => messageId)).toEqual([
      "$page-3",
      "$page-4",
    ]);
    expect(searchRoomEvents).toHaveBeenCalledTimes(1);
    index.close();
  });

  it("fills filtered server results across bounded pages", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const index = await openMessageSearchIndex({
      sessionId: session.id,
      persistence: "memory-only",
    });
    const searchRoomEvents = vi
      .fn()
      .mockResolvedValueOnce({
        records: [
          {
            roomId: OTHER_ROOM_ID,
            eventId: "$ordinary-message",
            senderId: "@bob:example.test",
            senderName: "Bob",
            body: "incident checklist is discussed here",
            timestamp: 200,
            kind: "message",
            source: "server",
            encrypted: false,
          },
        ],
        nextToken: "files-page",
        hasMore: true,
        highlights: [],
        availability: "available",
      })
      .mockResolvedValueOnce({
        records: [
          {
            roomId: OTHER_ROOM_ID,
            eventId: "$checklist-file",
            senderId: "@bob:example.test",
            senderName: "Bob",
            body: "incident checklist",
            timestamp: 100,
            kind: "file",
            attachmentName: "incident-checklist.pdf",
            attachmentMimeType: "application/pdf",
            source: "server",
            encrypted: false,
          },
        ],
        hasMore: false,
        highlights: [],
        availability: "available",
      });
    internal.session = session;
    internal.searchIndex = index;
    internal.conversations = [
      conversation(OTHER_ROOM_ID, "Operations", {
        isEncrypted: false,
        encryptionState: "unencrypted",
      }),
    ];
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      searchRoomEvents,
    } as unknown as MatrixGateway;
    startView([]);

    const response = await internal.globalSearch(
      request("incident checklist", { scope: "files", limit: 4 }),
    );

    expect(searchRoomEvents).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ nextToken: "files-page" }),
    );
    expect(response.results).toContainEqual(
      expect.objectContaining({
        kind: "file",
        messageId: "$checklist-file",
        title: "incident-checklist.pdf",
      }),
    );
    index.close();
  });

  it("drops historical context that resolves after the account changes", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.session = session;
    internal.conversations = [conversation(ROOM_ID, "Product planning")];
    internal.timelines.set(ROOM_ID, []);
    startView([]);
    let resolveContext!: (value: {
      roomId: string;
      eventId: string;
      messages: TimelineMessage[];
      focusIndex: number;
      hasMoreBefore: boolean;
      hasMoreAfter: boolean;
    }) => void;
    const loadEventContext = vi.fn(
      () =>
        new Promise<{
          roomId: string;
          eventId: string;
          messages: TimelineMessage[];
          focusIndex: number;
          hasMoreBefore: boolean;
          hasMoreAfter: boolean;
        }>((resolve) => {
          resolveContext = resolve;
        }),
    );
    internal.gateway = {
      connectionState: {
        status: "connected",
        changedAt: 1,
        attempt: 0,
      },
      loadEventContext,
    } as unknown as MatrixGateway;

    const opening = internal.openGlobalSearchResult({
      id: `message:${ROOM_ID}:$late`,
      kind: "message",
      title: "Alice",
      conversationId: ROOM_ID,
      messageId: "$late",
    });
    internal.lifecycle += 1;
    internal.session = { ...session, id: "replacement-session" };
    resolveContext({
      roomId: ROOM_ID,
      eventId: "$late",
      messages: [message("$late", "Must not cross accounts")],
      focusIndex: 0,
      hasMoreBefore: false,
      hasMoreAfter: false,
    });
    await opening;

    expect(internal.timelines.get(ROOM_ID)).toEqual([]);
    expect(useDelimaStore.getState().view).not.toMatchObject({
      activeConversation: { focusMessageId: "$late" },
    });
  });

  it("stops immediately when a search request is already aborted", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    const abort = new AbortController();
    abort.abort(new DOMException("cancelled", "AbortError"));
    await expect(
      internal.globalSearch(request("roadmap", { signal: abort.signal })),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
