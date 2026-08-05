import { beforeEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type {
  ConnectionState,
  Conversation,
  TimelineMessage,
} from "@/src/domain/models";
import type {
  MatrixGateway,
  MatrixGatewayEvent,
  MatrixSession,
  TimelinePage,
} from "@/src/services/matrix-service";
import type { DelimaStorage } from "@/src/storage";

const ROOM_A = "!alpha:example.test";
const ROOM_B = "!bravo:example.test";
const CURRENT_USER_ID = "@me:example.test";

const session: MatrixSession = {
  id: "loading-session",
  serverUrl: "https://example.test",
  userId: CURRENT_USER_ID,
  deviceId: "LOADING",
  accessToken: "access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

interface ControllerInternals {
  gateway: MatrixGateway | null;
  storage: DelimaStorage | null;
  session: MatrixSession | null;
  conversations: Conversation[];
  timelines: Map<string, TimelineMessage[]>;
  startDomainWorkspace(
    activeSession: MatrixSession,
    activeConversationId?: string,
    loading?: boolean,
  ): void;
  handleGatewayEvent(event: MatrixGatewayEvent): void;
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
    participantCount: 2,
    membership: "joined",
    isEncrypted: false,
    encryptionState: "unencrypted",
    isMuted: false,
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

function message(
  roomId: string,
  eventId: string,
  body = "Visible message",
): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId,
    senderId: "@alice:example.test",
    senderName: "Alice",
    timestamp: 100,
    kind: "text",
    body,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
  };
}

function connection(status: ConnectionState["status"]): ConnectionState {
  return { status, changedAt: 1, attempt: 0 };
}

interface GatewayMocks {
  readonly gateway: MatrixGateway;
  readonly getTimeline: ReturnType<typeof vi.fn>;
  readonly paginate: ReturnType<typeof vi.fn>;
  readonly hydrateConversationSummaries: ReturnType<typeof vi.fn>;
  readonly hydrateRoomMembers: ReturnType<typeof vi.fn>;
  readonly logout: ReturnType<typeof vi.fn>;
}

function gatewayMocks(options: {
  status?: ConnectionState["status"];
  getTimeline?: (roomId: string) => readonly TimelineMessage[];
  paginate?: (roomId: string, limit?: number) => Promise<TimelinePage>;
} = {}): GatewayMocks {
  const getTimeline = vi.fn(
    options.getTimeline ?? (() => [] as readonly TimelineMessage[]),
  );
  const paginate = vi.fn(
    options.paginate ??
      (async (roomId: string) => ({
        roomId,
        messages: [],
        hasMore: false,
      })),
  );
  const hydrateConversationSummaries = vi.fn(async () => undefined);
  const hydrateRoomMembers = vi.fn(async () => undefined);
  const logout = vi.fn(async () => undefined);
  const gateway = {
    connectionState: connection(options.status ?? "connected"),
    cryptoState: "ready",
    currentSession: session,
    getTimeline,
    paginate,
    hydrateConversationSummaries,
    hydrateRoomMembers,
    logout,
  } as unknown as MatrixGateway;
  return {
    gateway,
    getTimeline,
    paginate,
    hydrateConversationSummaries,
    hydrateRoomMembers,
    logout,
  };
}

function startController(
  gateway: MatrixGateway,
  conversations: readonly Conversation[],
  activeConversationId = conversations[0]?.id,
  storage: DelimaStorage | null = null,
): { controller: DelimaController; internal: ControllerInternals } {
  const controller = new DelimaController();
  const internal = controller as unknown as ControllerInternals;
  internal.gateway = gateway;
  internal.storage = storage;
  internal.session = session;
  internal.conversations = [...conversations];
  internal.startDomainWorkspace(session, activeConversationId);
  return { controller, internal };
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

describe("DelimaController prepared-room loading", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  it("hydrates summaries after authoritative sync and members for active/opened rooms with a bounded threshold", async () => {
    const alphaMessage = message(ROOM_A, "$alpha");
    const bravoMessage = message(ROOM_B, "$bravo");
    const mocks = gatewayMocks({
      getTimeline: (roomId) =>
        roomId === ROOM_A ? [alphaMessage] : [bravoMessage],
    });
    const alpha = conversation(ROOM_A, "Alpha");
    const bravo = conversation(ROOM_B, "Bravo");
    const { controller, internal } = startController(
      mocks.gateway,
      [alpha, bravo],
      ROOM_A,
    );

    internal.handleGatewayEvent({
      type: "conversations",
      source: "sync",
      conversations: [alpha, bravo],
    });

    await vi.waitFor(() => {
      expect(mocks.hydrateConversationSummaries).toHaveBeenCalledTimes(1);
      expect(mocks.hydrateRoomMembers).toHaveBeenCalledWith(ROOM_A, 10);
    });

    controller.actions.onOpenConversation(ROOM_B);

    await vi.waitFor(() => {
      expect(mocks.hydrateRoomMembers).toHaveBeenCalledWith(ROOM_B, 10);
    });
    expect(
      mocks.hydrateRoomMembers.mock.calls.every(
        ([, maximum]) => typeof maximum === "number" && maximum <= 10,
      ),
    ).toBe(true);
  });

  it("repairs unresolved rooms from a connected post-import cache snapshot", async () => {
    const visible = message(ROOM_A, "$already-loaded");
    const mocks = gatewayMocks({ getTimeline: () => [visible] });
    const alpha = conversation(ROOM_A, "Alpha");
    const { internal } = startController(
      mocks.gateway,
      [alpha],
      ROOM_A,
    );
    internal.timelines.set(ROOM_A, [visible]);

    internal.handleGatewayEvent({
      type: "conversations",
      source: "cache",
      conversations: [alpha],
    });

    expect(mocks.hydrateConversationSummaries).toHaveBeenCalledTimes(1);
    mocks.getTimeline.mockClear();
    internal.handleGatewayEvent({
      type: "conversation",
      conversation: { ...alpha, participantCount: 2 },
    });
    expect(mocks.getTimeline).not.toHaveBeenCalled();
  });

  it("continues past a relation/state-only page until a displayable message appears", async () => {
    const visible = message(ROOM_A, "$visible");
    const mocks = gatewayMocks({
      getTimeline: () => [],
      paginate: vi
        .fn()
        .mockResolvedValueOnce({
          roomId: ROOM_A,
          messages: [],
          hasMore: true,
        })
        .mockResolvedValueOnce({
          roomId: ROOM_A,
          messages: [visible],
          hasMore: true,
        }),
    });
    const { controller, internal } = startController(
      mocks.gateway,
      [conversation(ROOM_A, "Alpha")],
      ROOM_A,
    );

    controller.actions.onOpenConversation(ROOM_A);

    await vi.waitFor(() => expect(mocks.paginate).toHaveBeenCalledTimes(2));
    expect(mocks.paginate).toHaveBeenNthCalledWith(1, ROOM_A, 100);
    expect(mocks.paginate).toHaveBeenNthCalledWith(2, ROOM_A, 100);
    expect(internal.timelines.get(ROOM_A)?.map(({ id }) => id)).toEqual([
      "$visible",
    ]);
  });

  it("auto-pages the active empty room after prepared sync without requiring a click", async () => {
    const visible = message(ROOM_A, "$prepared-history");
    const mocks = gatewayMocks({
      getTimeline: () => [],
      paginate: async (roomId) => ({
        roomId,
        messages: [visible],
        hasMore: true,
      }),
    });
    const alpha = conversation(ROOM_A, "Alpha");
    const { internal } = startController(
      mocks.gateway,
      [alpha],
      ROOM_A,
    );

    internal.handleGatewayEvent({
      type: "conversations",
      source: "sync",
      conversations: [alpha],
    });

    await vi.waitFor(() => expect(mocks.paginate).toHaveBeenCalledTimes(1));
    expect(internal.timelines.get(ROOM_A)?.map(({ id }) => id)).toEqual([
      "$prepared-history",
    ]);
  });

  it("stops automatic pagination when the server confirms the room is complete", async () => {
    const mocks = gatewayMocks({
      getTimeline: () => [],
      paginate: async (roomId) => ({ roomId, messages: [], hasMore: false }),
    });
    const { controller } = startController(
      mocks.gateway,
      [conversation(ROOM_A, "Alpha")],
      ROOM_A,
    );

    controller.actions.onOpenConversation(ROOM_A);

    await vi.waitFor(() => expect(mocks.paginate).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => {
      expect(
        useDelimaStore.getState().conversationDetails[ROOM_A]?.historyState,
      ).toBe("complete");
    });
  });

  it("does not auto-page while the gateway is not connected", async () => {
    const mocks = gatewayMocks({ status: "connecting", getTimeline: () => [] });
    const { controller } = startController(
      mocks.gateway,
      [conversation(ROOM_A, "Alpha")],
      ROOM_A,
    );

    controller.actions.onOpenConversation(ROOM_A);

    await vi.waitFor(() => expect(mocks.getTimeline).toHaveBeenCalled());
    expect(mocks.paginate).not.toHaveBeenCalled();
  });

  it("does not continue automatic pagination after a rapid room switch", async () => {
    const firstPage = deferred<TimelinePage>();
    const bravoMessage = message(ROOM_B, "$bravo");
    const mocks = gatewayMocks({
      getTimeline: (roomId) => (roomId === ROOM_B ? [bravoMessage] : []),
      paginate: () => firstPage.promise,
    });
    const { controller } = startController(
      mocks.gateway,
      [conversation(ROOM_A, "Alpha"), conversation(ROOM_B, "Bravo")],
      ROOM_A,
    );

    controller.actions.onOpenConversation(ROOM_A);
    await vi.waitFor(() => expect(mocks.paginate).toHaveBeenCalledTimes(1));

    controller.actions.onOpenConversation(ROOM_B);
    firstPage.resolve({ roomId: ROOM_A, messages: [], hasMore: true });

    await vi.waitFor(() => {
      const view = useDelimaStore.getState().view;
      expect(view.mode === "app" ? view.activeConversationId : undefined).toBe(
        ROOM_B,
      );
    });
    await Promise.resolve();
    expect(mocks.paginate).toHaveBeenCalledTimes(1);
  });

  it("never persists plaintext recovered by encrypted-room auto-history", async () => {
    const recovered = message(ROOM_A, "$secure-history", "Recovered plaintext");
    const mocks = gatewayMocks({
      getTimeline: () => [],
      paginate: async (roomId) => ({
        roomId,
        messages: [recovered],
        hasMore: false,
      }),
    });
    const putTimeline = vi.fn(async () => undefined);
    const deleteTimeline = vi.fn(async () => undefined);
    const storage = {
      setMetadata: vi.fn(async () => undefined),
      putTimeline,
      deleteTimeline,
    } as unknown as DelimaStorage;
    const secureRoom = conversation(ROOM_A, "Secure Alpha", {
      isEncrypted: true,
      encryptionState: "encrypted",
    });
    const { controller, internal } = startController(
      mocks.gateway,
      [secureRoom],
      ROOM_A,
      storage,
    );

    controller.actions.onOpenConversation(ROOM_A);

    await vi.waitFor(() => expect(mocks.paginate).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(deleteTimeline).toHaveBeenCalled());
    expect(internal.timelines.get(ROOM_A)?.[0]?.body).toBe(
      "Recovered plaintext",
    );
    expect(putTimeline).not.toHaveBeenCalled();
  });

  it("does not let a deferred timeline read cross an account boundary", async () => {
    const oldCache = deferred<Awaited<ReturnType<DelimaStorage["getTimeline"]>>>();
    const newSession: MatrixSession = {
      ...session,
      id: "next-loading-session",
      userId: "@other:example.test",
      deviceId: "NEXT",
    };
    const oldMessage = message(ROOM_A, "$old-account", "Old account message");
    const newMessage = message(ROOM_A, "$new-account", "New account message");
    const getTimeline = vi.fn((sessionId: string, roomId: string) => {
      if (sessionId === session.id) return oldCache.promise;
      return Promise.resolve({
        key: `${sessionId}:${roomId}`,
        sessionId,
        roomId,
        messages: [newMessage],
        updatedAt: 2,
        schemaVersion: 1 as const,
      });
    });
    const storage = {
      getTimeline,
      setMetadata: vi.fn(async () => undefined),
      putTimeline: vi.fn(async () => undefined),
      deleteTimeline: vi.fn(async () => undefined),
      putConversations: vi.fn(async () => undefined),
    } as unknown as DelimaStorage;
    const mocks = gatewayMocks({ getTimeline: () => [] });
    const room = conversation(ROOM_A, "Alpha");
    const { controller, internal } = startController(
      mocks.gateway,
      [room],
      ROOM_A,
      storage,
    );

    controller.actions.onOpenConversation(ROOM_A);
    await vi.waitFor(() => {
      expect(getTimeline).toHaveBeenCalledWith(session.id, ROOM_A);
    });

    internal.session = newSession;
    internal.timelines.clear();
    internal.conversations = [room];
    internal.startDomainWorkspace(newSession, ROOM_A);
    controller.actions.onOpenConversation(ROOM_A);

    await vi.waitFor(() => {
      expect(getTimeline).toHaveBeenCalledWith(newSession.id, ROOM_A);
      expect(internal.timelines.get(ROOM_A)?.[0]?.body).toBe(
        "New account message",
      );
    });

    oldCache.resolve({
      key: `${session.id}:${ROOM_A}`,
      sessionId: session.id,
      roomId: ROOM_A,
      messages: [oldMessage],
      updatedAt: 1,
      schemaVersion: 1,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(internal.timelines.get(ROOM_A)?.map(({ body }) => body)).toEqual([
      "New account message",
    ]);
  });

  it("ignores a deferred timeline read after logout", async () => {
    const cached = deferred<Awaited<ReturnType<DelimaStorage["getTimeline"]>>>();
    const getTimeline = vi.fn(() => cached.promise);
    const storage = {
      getTimeline,
      setMetadata: vi.fn(async () => undefined),
      putTimeline: vi.fn(async () => undefined),
      deleteTimeline: vi.fn(async () => undefined),
      putConversations: vi.fn(async () => undefined),
      clearSession: vi.fn(async () => undefined),
    } as unknown as DelimaStorage;
    const mocks = gatewayMocks({ getTimeline: () => [] });
    const { controller, internal } = startController(
      mocks.gateway,
      [conversation(ROOM_A, "Alpha")],
      ROOM_A,
      storage,
    );

    controller.actions.onOpenConversation(ROOM_A);
    await vi.waitFor(() => expect(getTimeline).toHaveBeenCalledTimes(1));
    await controller.actions.onLogout();

    cached.resolve({
      key: `${session.id}:${ROOM_A}`,
      sessionId: session.id,
      roomId: ROOM_A,
      messages: [message(ROOM_A, "$signed-out", "Signed-out plaintext")],
      updatedAt: 1,
      schemaVersion: 1,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(internal.timelines.has(ROOM_A)).toBe(false);
    expect(useDelimaStore.getState().view.mode).toBe("auth");
  });
});
