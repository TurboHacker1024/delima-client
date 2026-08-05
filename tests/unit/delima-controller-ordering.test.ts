import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type { Conversation, TimelineMessage } from "@/src/domain/models";
import type {
  MatrixGatewayEvent,
  MatrixSession,
} from "@/src/services/matrix-service";
import type { DelimaStorage } from "@/src/storage";

const session: MatrixSession = {
  id: "ordering-session",
  serverUrl: "https://example.test",
  userId: "@me:example.test",
  deviceId: "ORDERING",
  accessToken: "access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

interface ControllerInternals {
  session: MatrixSession | null;
  storage: DelimaStorage | null;
  conversations: Conversation[];
  startDomainWorkspace(
    activeSession: MatrixSession,
    activeConversationId?: string,
    loading?: boolean,
  ): void;
  handleGatewayEvent(event: MatrixGatewayEvent): void;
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

function conversation(
  id: string,
  name: string,
  lastActivityAt?: number,
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    name,
    participantNames: [],
    membership: "joined",
    isEncrypted: false,
    encryptionState: "unencrypted",
    isMuted: false,
    ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

function startController(
  conversations: readonly Conversation[],
): { controller: DelimaController; internal: ControllerInternals } {
  const controller = new DelimaController();
  const internal = controller as unknown as ControllerInternals;
  internal.session = session;
  internal.conversations = [...conversations];
  internal.startDomainWorkspace(session);
  return { controller, internal };
}

function storedOrder(): string[] {
  const view = useDelimaStore.getState().view;
  return view.mode === "app"
    ? view.conversations.map(({ id }) => id)
    : [];
}

describe("DelimaController conversation ordering", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["sync", "incremental"] as const)(
    "sorts an authoritative %s snapshot even after restored rooms rendered",
    (source) => {
      const { internal } = startController([
        conversation("!alpha", "Alpha", 300),
        conversation("!bravo", "Bravo", 200),
      ]);

      internal.handleGatewayEvent({
        type: "conversations",
        source,
        conversations: [
          conversation("!alpha", "Alpha", 100),
          conversation("!bravo", "Bravo", 400),
        ],
      });

      expect(internal.conversations.map(({ id }) => id)).toEqual([
        "!bravo",
        "!alpha",
      ]);
      expect(storedOrder()).toEqual(["!bravo", "!alpha"]);
    },
  );

  it("merges an early SDK cache without wiping or downgrading restored rooms", () => {
    const { internal } = startController([
      conversation("!known", "Known room", 500, {
        participantNames: ["Alice", "Bob"],
        lastMessagePreview: "Restored latest message",
      }),
      conversation("!restored-only", "Restored only", 400),
    ]);

    internal.handleGatewayEvent({
      type: "conversations",
      source: "cache",
      conversations: [
        conversation("!known", "Unnamed conversation", undefined, {
          participantNames: [],
        }),
        conversation("!sdk-only", "SDK only", 600),
      ],
    });

    expect(internal.conversations.map(({ id }) => id)).toEqual([
      "!sdk-only",
      "!known",
      "!restored-only",
    ]);
    expect(
      internal.conversations.find(({ id }) => id === "!known"),
    ).toMatchObject({
      name: "Known room",
      participantNames: ["Alice", "Bob"],
      lastActivityAt: 500,
      lastMessagePreview: "Restored latest message",
    });
    expect(storedOrder()).toEqual([
      "!sdk-only",
      "!known",
      "!restored-only",
    ]);
  });

  it("moves a room to the top when a live conversation update has newer activity", () => {
    const { internal } = startController([
      conversation("!alpha", "Alpha", 500),
      conversation("!bravo", "Bravo", 400),
    ]);
    const untouchedDetail = useDelimaStore.getState().conversationDetails["!alpha"];

    internal.handleGatewayEvent({
      type: "conversation",
      conversation: conversation("!bravo", "Bravo", 700, {
        lastMessagePreview: "Newest live message",
      }),
    });

    expect(internal.conversations.map(({ id }) => id)).toEqual([
      "!bravo",
      "!alpha",
    ]);
    expect(storedOrder()).toEqual(["!bravo", "!alpha"]);
    expect(useDelimaStore.getState().conversationDetails["!alpha"]).toBe(
      untouchedDetail,
    );
  });

  it("promotes a room as soon as its message arrives, before a summary event", () => {
    const { internal } = startController([
      conversation("!alpha", "Alpha", 500),
      conversation("!bravo", "Bravo", 400),
    ]);
    const newest: TimelineMessage = {
      id: "$newest",
      eventId: "$newest",
      roomId: "!bravo",
      senderId: "@alice:example.test",
      senderName: "Alice",
      timestamp: 700,
      kind: "text",
      body: "Newest message",
      deliveryState: "sent",
      isEdited: false,
      isHighlight: false,
      sendAttempt: 1,
    };

    internal.handleGatewayEvent({
      type: "messages",
      roomId: "!bravo",
      messages: [newest],
      mode: "append",
      live: true,
    });

    expect(internal.conversations.map(({ id }) => id)).toEqual([
      "!bravo",
      "!alpha",
    ]);
    expect(internal.conversations[0]).toMatchObject({
      lastActivityAt: 700,
      lastMessagePreview: "Newest message",
    });
  });

  it("coalesces background room repairs and persists one roster-free snapshot", async () => {
    vi.useFakeTimers();
    const rooms = Array.from({ length: 40 }, (_, index) =>
      conversation(`!room-${index}`, `Room ${index}`, index, {
        participantCount: 4,
        participantNames: ["Ada", "Grace", "Linus"],
        membersComplete: true,
      }),
    );
    const { internal } = startController(rooms);
    const putConversations = vi.fn(
      async (
        sessionId: string,
        conversations: readonly Conversation[],
      ) => {
        void sessionId;
        void conversations;
      },
    );
    internal.storage = { putConversations } as unknown as DelimaStorage;

    rooms.forEach((room, index) => {
      internal.handleGatewayEvent({
        type: "conversation",
        coalesce: true,
        conversation: {
          ...room,
          lastActivityAt: 1_000 + index,
        },
      });
    });

    await vi.advanceTimersByTimeAsync(100);

    expect(storedOrder()[0]).toBe("!room-39");
    expect(putConversations).toHaveBeenCalledTimes(1);
    const persisted = putConversations.mock.calls[0]?.[1] as
      | readonly Conversation[]
      | undefined;
    expect(persisted).toHaveLength(40);
    expect(
      persisted?.every(
        (room) =>
          room.participantNames.length === 0 &&
          !("membersComplete" in room),
      ),
    ).toBe(true);
  });

  it("waits for an in-flight conversation write before clearing logout data", async () => {
    vi.useFakeTimers();
    const { controller, internal } = startController([
      conversation("!room", "Room", 1),
    ]);
    const pending = deferred<void>();
    const putConversations = vi.fn(() => pending.promise);
    const clearSession = vi.fn(async () => undefined);
    internal.storage = {
      putConversations,
      clearSession,
    } as unknown as DelimaStorage;
    internal.handleGatewayEvent({
      type: "conversation",
      conversation: conversation("!room", "Room", 2),
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(putConversations).toHaveBeenCalledTimes(1);

    const logout = controller.actions.onLogout();
    await Promise.resolve();
    expect(clearSession).not.toHaveBeenCalled();

    pending.resolve(undefined);
    await logout;
    expect(clearSession).toHaveBeenCalledWith(session.id);
  });
});
