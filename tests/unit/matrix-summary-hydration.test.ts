import { describe, expect, it, vi, type Mock } from "vitest";
import { MatrixSdkGateway, type MatrixGatewayEvent } from "../../src/matrix";
import type {
  MatrixClientFactory,
  MatrixSdkClient,
  MatrixSdkEvent,
  MatrixSdkListener,
  MatrixSdkRoom,
  MatrixSdkTimeline,
} from "../../src/matrix/sdk-types";
import type { MatrixSession } from "../../src/matrix/types";

interface TestRoom extends MatrixSdkRoom {
  readonly events: MatrixSdkEvent[];
  readonly timeline: MatrixSdkTimeline;
  setBackToken(token: string | null): void;
}

interface TestClient extends MatrixSdkClient {
  readonly listeners: Map<string, Set<MatrixSdkListener>>;
  readonly paginateEventTimeline: Mock<
    NonNullable<MatrixSdkClient["paginateEventTimeline"]>
  >;
}

function messageEvent(
  eventId: string,
  timestamp = 100,
  roomId = "!room:example.test",
): MatrixSdkEvent {
  return {
    status: null,
    getId: () => eventId,
    getTxnId: () => undefined,
    getSender: () => "@alice:example.test",
    getRoomId: () => roomId,
    getTs: () => timestamp,
    getType: () => "m.room.message",
    getWireType: () => "m.room.message",
    getContent: () => ({ msgtype: "m.text", body: `Message ${eventId}` }),
    getOriginalContent: () => ({
      msgtype: "m.text",
      body: `Message ${eventId}`,
    }),
    getUnsigned: () => ({}),
    isEncrypted: () => false,
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getClearContent: () => null,
  };
}

function stateEvent(
  eventId: string,
  roomId = "!room:example.test",
): MatrixSdkEvent {
  return {
    ...messageEvent(eventId, 50, roomId),
    getType: () => "m.room.topic",
    getWireType: () => "m.room.topic",
    getContent: () => ({ topic: "State only" }),
    getOriginalContent: () => ({ topic: "State only" }),
  };
}

function relationEvent(
  eventId: string,
  roomId = "!room:example.test",
): MatrixSdkEvent {
  return {
    ...messageEvent(eventId, 60, roomId),
    getType: () => "m.reaction",
    getWireType: () => "m.reaction",
    getContent: () => ({
      "m.relates_to": {
        rel_type: "m.annotation",
        event_id: "$target",
        key: "👍",
      },
    }),
    getOriginalContent: () => ({
      "m.relates_to": {
        rel_type: "m.annotation",
        event_id: "$target",
        key: "👍",
      },
    }),
  };
}

function testRoom(
  roomId: string,
  initialEvents: MatrixSdkEvent[] = [],
): TestRoom {
  const events = initialEvents;
  let backToken: string | null = "back-0";
  const timeline: MatrixSdkTimeline = {
    getEvents: () => events,
    getPaginationToken: () => backToken,
  };
  return {
    roomId,
    name: roomId,
    events,
    timeline,
    setBackToken: (token) => {
      backToken = token;
    },
    getCanonicalAlias: () => null,
    getMembers: () => [],
    getMember: () => null,
    getMyMembership: () => "join",
    getUnreadNotificationCount: () => 0,
    getAvatarUrl: () => null,
    hasEncryptionStateEvent: () => false,
    getLiveTimeline: () => timeline,
    findEventById: (eventId) =>
      events.find((event) => event.getId() === eventId),
  };
}

function testClient(
  rooms: TestRoom[],
  identity: { readonly userId?: string; readonly deviceId?: string } = {},
): TestClient {
  const listeners = new Map<string, Set<MatrixSdkListener>>();
  const userId = identity.userId ?? "@me:example.test";
  const deviceId = identity.deviceId ?? "DEVICE";
  return {
    listeners,
    on: (eventName, listener) => {
      const eventListeners =
        listeners.get(eventName) ?? new Set<MatrixSdkListener>();
      eventListeners.add(listener);
      listeners.set(eventName, eventListeners);
    },
    off: (eventName, listener) => {
      listeners.get(eventName)?.delete(listener);
    },
    startClient: vi.fn(async () => undefined),
    stopClient: vi.fn(() => undefined),
    whoami: vi.fn(async () => ({ user_id: userId, device_id: deviceId })),
    getUserId: () => userId,
    getRooms: () => rooms,
    getRoom: (roomId) => rooms.find((room) => room.roomId === roomId) ?? null,
    getPushActionsForEvent: () => ({
      notify: true,
      tweaks: { highlight: false },
    }),
    paginateEventTimeline: vi.fn(async () => false),
  };
}

function queuedFactory(clients: TestClient[]): MatrixClientFactory {
  return {
    create: vi.fn(async () => {
      const client = clients.shift();
      if (!client) throw new Error("No queued Matrix client");
      return { client, storageNamespace: `summary-${client.getUserId()}` };
    }),
  };
}

function session(
  overrides: Partial<MatrixSession> = {},
): MatrixSession {
  return {
    id: "session",
    serverUrl: "https://example.test",
    userId: "@me:example.test",
    deviceId: "DEVICE",
    accessToken: "access-token",
    createdAt: 1,
    lastUsedAt: 1,
    ...overrides,
  };
}

function emitSync(
  client: TestClient,
  data: { readonly fromCache?: boolean } = {},
): void {
  client.listeners
    .get("sync")
    ?.forEach((listener) => listener("PREPARED", null, data));
}

async function connectedGateway(
  client: TestClient,
  activeSession = session(),
): Promise<MatrixSdkGateway> {
  const gateway = new MatrixSdkGateway({
    factory: queuedFactory([client]),
  });
  await gateway.restoreSession(activeSession);
  await gateway.start();
  emitSync(client, { fromCache: false });
  return gateway;
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

describe("MatrixSdkGateway conversation summary hydration", () => {
  it("does not request history before a real sync is connected", async () => {
    const unresolved = testRoom("!unresolved:example.test");
    const client = testClient([unresolved]);
    const gateway = new MatrixSdkGateway({ factory: queuedFactory([client]) });
    await gateway.restoreSession(session());
    await gateway.start();
    emitSync(client, { fromCache: true });

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).not.toHaveBeenCalled();
  });

  it("paginates only rooms still lacking a displayable latest event", async () => {
    const resolved = testRoom("!resolved:example.test", [
      messageEvent("$latest", 200, "!resolved:example.test"),
    ]);
    const unresolved = testRoom("!unresolved:example.test");
    const client = testClient([resolved, unresolved]);
    const gateway = await connectedGateway(client);

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(1);
    expect(client.paginateEventTimeline).toHaveBeenCalledWith(
      unresolved.timeline,
      { backwards: true, limit: 50 },
    );
  });

  it("bounds concurrent unresolved-room pagination at four", async () => {
    const rooms = Array.from({ length: 11 }, (_, index) =>
      testRoom(`!room-${index}:example.test`),
    );
    const client = testClient(rooms);
    let active = 0;
    let maximumActive = 0;
    client.paginateEventTimeline.mockImplementation(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      active -= 1;
      return false;
    });
    const gateway = await connectedGateway(client);

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(rooms.length);
    expect(maximumActive).toBe(4);
  });

  it("continues past relation/state-only pages until a message is displayable", async () => {
    const room = testRoom("!mixed:example.test", [
      stateEvent("$initial-state", "!mixed:example.test"),
    ]);
    const client = testClient([room]);
    client.paginateEventTimeline
      .mockImplementationOnce(async () => {
        room.events.unshift(relationEvent("$relation", room.roomId));
        room.setBackToken("back-1");
        return true;
      })
      .mockImplementationOnce(async () => {
        room.events.unshift(messageEvent("$message", 25, room.roomId));
        room.setBackToken(null);
        return false;
      });
    const gateway = await connectedGateway(client);
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(2);
    expect(gateway.getConversations()).toContainEqual(
      expect.objectContaining({
        id: room.roomId,
        lastActivityAt: 25,
        lastMessagePreview: "Message $message",
      }),
    );
    expect(
      received.filter((event) => event.type === "conversation"),
    ).toEqual([
      expect.objectContaining({
        type: "conversation",
        coalesce: true,
        conversation: expect.objectContaining({
          id: room.roomId,
          lastActivityAt: 25,
        }),
      }),
    ]);
  });

  it("bounds both per-room pages and total continuation requests", async () => {
    const rooms = Array.from({ length: 40 }, (_, index) =>
      testRoom(`!bounded-${index}:example.test`),
    );
    const byTimeline = new Map(
      rooms.map((room) => [room.timeline, room] as const),
    );
    const pageCounts = new Map<string, number>();
    const client = testClient(rooms);
    client.paginateEventTimeline.mockImplementation(async (timeline) => {
      const room = byTimeline.get(timeline);
      if (!room) return false;
      const page = (pageCounts.get(room.roomId) ?? 0) + 1;
      pageCounts.set(room.roomId, page);
      room.events.unshift(
        relationEvent(`$relation-${page}`, room.roomId),
      );
      room.setBackToken(`back-${page}`);
      return true;
    });
    const gateway = await connectedGateway(client);

    await gateway.hydrateConversationSummaries();

    // Every room receives one fair initial request; at most 100 continuation
    // requests are shared across the pass, and no room can exceed four pages.
    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(140);
    expect(Math.max(...pageCounts.values())).toBe(4);
  });

  it("stops when a pagination token cycles back to one already visited", async () => {
    const room = testRoom("!cycle:example.test");
    const client = testClient([room]);
    client.paginateEventTimeline
      .mockImplementationOnce(async () => {
        room.events.unshift(relationEvent("$cycle-1", room.roomId));
        room.setBackToken("back-1");
        return true;
      })
      .mockImplementationOnce(async () => {
        room.events.unshift(relationEvent("$cycle-2", room.roomId));
        room.setBackToken("back-0");
        return true;
      });
    const gateway = await connectedGateway(client);

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(2);
  });

  it("stops when a homeserver reports more history without making progress", async () => {
    const room = testRoom("!stuck:example.test");
    const client = testClient([room]);
    client.paginateEventTimeline.mockResolvedValue(true);
    const gateway = await connectedGateway(client);

    await gateway.hydrateConversationSummaries();

    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(1);
  });

  it("single-flights duplicate summary hydration calls", async () => {
    const room = testRoom("!single-flight:example.test");
    const client = testClient([room]);
    const pending = deferred<boolean>();
    client.paginateEventTimeline.mockImplementation(() => pending.promise);
    const gateway = await connectedGateway(client);

    const first = gateway.hydrateConversationSummaries();
    const duplicate = gateway.hydrateConversationSummaries();

    expect(duplicate).toBe(first);
    expect(client.paginateEventTimeline).toHaveBeenCalledTimes(1);
    pending.resolve(false);
    await first;
  });

  it("does not emit a stale completion after the active session changes", async () => {
    const oldRoom = testRoom("!old:example.test");
    const oldClient = testClient([oldRoom]);
    const newClient = testClient([], {
      userId: "@other:example.test",
      deviceId: "OTHER",
    });
    const factory = queuedFactory([oldClient, newClient]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSync(oldClient, { fromCache: false });
    const pending = deferred<boolean>();
    oldClient.paginateEventTimeline.mockImplementation(async () => {
      await pending.promise;
      oldRoom.events.unshift(messageEvent("$stale", 300, oldRoom.roomId));
      return false;
    });

    const hydration = gateway.hydrateConversationSummaries();
    await gateway.restoreSession(
      session({
        id: "other-session",
        userId: "@other:example.test",
        deviceId: "OTHER",
      }),
    );
    received.length = 0;
    pending.resolve(false);
    await hydration;

    expect(
      received.some(
        (event) =>
          event.type === "conversation" && event.conversation.id === oldRoom.roomId,
      ),
    ).toBe(false);
  });

  it("does not emit hydration from a stopped run after the same client restarts", async () => {
    const room = testRoom("!restart:example.test");
    const client = testClient([room]);
    const gateway = await connectedGateway(client);
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    const pending = deferred<boolean>();
    client.paginateEventTimeline.mockImplementation(async () => {
      await pending.promise;
      room.events.unshift(messageEvent("$old-run", 300, room.roomId));
      return false;
    });

    const hydration = gateway.hydrateConversationSummaries();
    gateway.stop();
    await gateway.start();
    emitSync(client, { fromCache: false });
    received.length = 0;
    pending.resolve(false);
    await hydration;

    expect(
      received.some((event) => event.type === "conversation"),
    ).toBe(false);
  });
});
