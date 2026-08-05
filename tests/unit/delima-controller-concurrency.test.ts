import { beforeEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type { Conversation, TimelineMessage } from "@/src/domain/models";
import type { DelimaStorage } from "@/src/storage";
import type { DelimaSettingsViewModel } from "@/src/ui/types";
import type {
  MatrixGateway,
  MatrixGatewayEvent,
  MatrixSession,
  SendMessageResult,
} from "@/src/services/matrix-service";

const ROOM_ID = "!room:example.test";
const CURRENT_USER_ID = "@me:example.test";
const ALICE_ID = "@alice:example.test";
const BOB_ID = "@bob:example.test";

const session: MatrixSession = {
  id: "session",
  serverUrl: "https://example.test",
  userId: CURRENT_USER_ID,
  deviceId: "DEVICE",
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
  pendingDeviceVerification?: DelimaSettingsViewModel["security"]["pendingDeviceVerification"];
  handleGatewayEvent(event: MatrixGatewayEvent): void;
  currentSettings(encryptedMessagingAvailable: boolean): DelimaSettingsViewModel;
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

function message(
  id: string,
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id,
    eventId: id,
    roomId: ROOM_ID,
    senderId: CURRENT_USER_ID,
    senderName: "Me",
    timestamp: id === "$target" ? 1 : 2,
    kind: "text",
    body: id === "$target" ? "Original body" : "Concurrent message",
    formattedBody: id === "$target" ? "<strong>Original body</strong>" : undefined,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

function install(
  controller: DelimaController,
  gateway: MatrixGateway,
  target: TimelineMessage,
): ControllerInternals {
  const internal = controller as unknown as ControllerInternals;
  internal.gateway = gateway;
  internal.session = session;
  internal.timelines.set(ROOM_ID, [target]);
  return internal;
}

function timeline(internal: ControllerInternals): TimelineMessage[] {
  return internal.timelines.get(ROOM_ID) ?? [];
}

function upsertConcurrently(
  internal: ControllerInternals,
  messages: readonly TimelineMessage[],
): void {
  internal.handleGatewayEvent({
    type: "messages",
    roomId: ROOM_ID,
    messages,
    mode: "upsert",
  });
}

function sent(eventId: string): SendMessageResult {
  return { eventId, transactionId: `txn:${eventId}` };
}

describe("DelimaController optimistic relation concurrency", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  it("rolls back only edit fields while retaining concurrent relations and messages", async () => {
    const edit = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      { editMessage: vi.fn(() => edit.promise) } as unknown as MatrixGateway,
      message("$target"),
    );

    const operation = controller.actions.onEditMessage!(
      ROOM_ID,
      "$target",
      "Optimistic edit",
    );
    const rejection = expect(operation).rejects.toThrow("edit failed");
    const optimistic = timeline(internal)[0]!;
    expect(optimistic.body).toBe("Optimistic edit");

    const concurrentReply = {
      targetEventId: "$parent",
      state: "available" as const,
      senderName: "Alice",
      preview: "Parent message",
      canJumpToEvent: true,
    };
    const concurrentReactions = [
      {
        key: "👍",
        count: 2,
        senderIds: [ALICE_ID, BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
    ];
    upsertConcurrently(internal, [
      { ...optimistic, reply: concurrentReply, reactions: concurrentReactions },
      message("$concurrent"),
    ]);

    edit.reject(new Error("edit failed"));
    await rejection;

    const latest = timeline(internal);
    expect(latest.map(({ id }) => id)).toEqual(["$target", "$concurrent"]);
    expect(latest[0]).toMatchObject({
      body: "Original body",
      formattedBody: "<strong>Original body</strong>",
      isEdited: false,
      reply: concurrentReply,
      reactions: concurrentReactions,
    });
  });

  it("does not overwrite a concurrent canonical edit when the local edit fails", async () => {
    const edit = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      { editMessage: vi.fn(() => edit.promise) } as unknown as MatrixGateway,
      message("$target"),
    );

    const operation = controller.actions.onEditMessage!(
      ROOM_ID,
      "$target",
      "Optimistic edit",
    );
    const rejection = expect(operation).rejects.toThrow("edit failed");
    upsertConcurrently(internal, [
      message("$target", {
        body: "Edited on another device",
        formattedBody: "<em>Edited on another device</em>",
        isEdited: true,
      }),
    ]);

    edit.reject(new Error("edit failed"));
    await rejection;

    expect(timeline(internal)[0]).toMatchObject({
      body: "Edited on another device",
      formattedBody: "<em>Edited on another device</em>",
      isEdited: true,
    });
  });

  it("rolls back only deletion fields while retaining concurrent relations and messages", async () => {
    const redact = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const originalAttachment = {
      kind: "file" as const,
      name: "notes.txt",
      mimeType: "text/plain",
      size: 12,
      url: "mxc://example.test/notes",
    };
    const internal = install(
      controller,
      { redactMessage: vi.fn(() => redact.promise) } as unknown as MatrixGateway,
      message("$target", {
        kind: "file",
        attachment: originalAttachment,
        reactions: [
          {
            key: "👍",
            count: 1,
            senderIds: [ALICE_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      }),
    );

    const operation = controller.actions.onDeleteMessage!(ROOM_ID, "$target");
    const rejection = expect(operation).rejects.toThrow("redaction failed");
    const optimistic = timeline(internal)[0]!;
    expect(optimistic.kind).toBe("redacted");

    const concurrentReactions = [
      {
        key: "👍",
        count: 2,
        senderIds: [ALICE_ID, BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
    ];
    const concurrentReply = {
      targetEventId: "$parent",
      state: "available" as const,
      preview: "Parent",
      canJumpToEvent: true,
    };
    upsertConcurrently(internal, [
      { ...optimistic, reactions: concurrentReactions, reply: concurrentReply },
      message("$concurrent"),
    ]);

    redact.reject(new Error("redaction failed"));
    await rejection;

    const latest = timeline(internal);
    expect(latest.map(({ id }) => id)).toEqual(["$target", "$concurrent"]);
    expect(latest[0]).toMatchObject({
      kind: "file",
      body: "Original body",
      formattedBody: "<strong>Original body</strong>",
      attachment: originalAttachment,
      reactions: concurrentReactions,
      reply: concurrentReply,
    });
  });

  it("merges a successful reaction add into the latest contributors and canonical identities", async () => {
    const sendReaction = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      {
        sendReaction: vi.fn(() => sendReaction.promise),
      } as unknown as MatrixGateway,
      message("$target", {
        reactions: [
          {
            key: "👍",
            count: 1,
            senderIds: [ALICE_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      }),
    );

    const operation = controller.actions.onToggleReaction!(
      ROOM_ID,
      "$target",
      "👍",
    );
    const optimistic = timeline(internal)[0]!;
    upsertConcurrently(internal, [
      {
        ...optimistic,
        reactions: [
          {
            key: "👍",
            count: 3,
            senderIds: [ALICE_ID, CURRENT_USER_ID, BOB_ID],
            hasCurrentUser: true,
            isPending: false,
            currentUserEventId: "$sync-echo",
          },
          {
            key: "❤️",
            count: 1,
            senderIds: [CURRENT_USER_ID],
            hasCurrentUser: true,
            isPending: false,
            currentUserEventId: "$heart-mine",
          },
        ],
      },
      message("$concurrent"),
    ]);

    sendReaction.resolve(sent("$gateway-result"));
    await operation;

    const latest = timeline(internal);
    expect(latest.map(({ id }) => id)).toEqual(["$target", "$concurrent"]);
    expect(latest[0]?.reactions).toEqual([
      {
        key: "👍",
        count: 3,
        senderIds: [ALICE_ID, CURRENT_USER_ID, BOB_ID],
        hasCurrentUser: true,
        isPending: false,
        currentUserEventId: "$sync-echo",
      },
      {
        key: "❤️",
        count: 1,
        senderIds: [CURRENT_USER_ID],
        hasCurrentUser: true,
        isPending: false,
        currentUserEventId: "$heart-mine",
      },
    ]);
  });

  it("removes only the optimistic user contribution when a reaction add fails", async () => {
    const sendReaction = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      {
        sendReaction: vi.fn(() => sendReaction.promise),
      } as unknown as MatrixGateway,
      message("$target", {
        reactions: [
          {
            key: "👍",
            count: 1,
            senderIds: [ALICE_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      }),
    );

    const operation = controller.actions.onToggleReaction!(
      ROOM_ID,
      "$target",
      "👍",
    );
    const rejection = expect(operation).rejects.toThrow("reaction failed");
    const optimistic = timeline(internal)[0]!;
    upsertConcurrently(internal, [
      {
        ...optimistic,
        reactions: [
          {
            key: "👍",
            count: 3,
            senderIds: [ALICE_ID, CURRENT_USER_ID, BOB_ID],
            hasCurrentUser: true,
            isPending: true,
          },
          {
            key: "❤️",
            count: 1,
            senderIds: [BOB_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      },
      message("$concurrent"),
    ]);

    sendReaction.reject(new Error("reaction failed"));
    await rejection;

    const latest = timeline(internal);
    expect(latest.map(({ id }) => id)).toEqual(["$target", "$concurrent"]);
    expect(latest[0]?.reactions).toEqual([
      {
        key: "👍",
        count: 2,
        senderIds: [ALICE_ID, BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
      {
        key: "❤️",
        count: 1,
        senderIds: [BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
    ]);
  });

  it("preserves a newer own canonical reaction when an older removal succeeds", async () => {
    const redact = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      { redactMessage: vi.fn(() => redact.promise) } as unknown as MatrixGateway,
      message("$target", {
        reactions: [
          {
            key: "👍",
            count: 2,
            senderIds: [ALICE_ID, CURRENT_USER_ID],
            hasCurrentUser: true,
            isPending: false,
            currentUserEventId: "$mine-old",
          },
        ],
      }),
    );

    const operation = controller.actions.onToggleReaction!(
      ROOM_ID,
      "$target",
      "👍",
    );
    const optimistic = timeline(internal)[0]!;
    upsertConcurrently(internal, [
      {
        ...optimistic,
        reactions: [
          {
            key: "👍",
            count: 3,
            senderIds: [ALICE_ID, BOB_ID, CURRENT_USER_ID],
            hasCurrentUser: true,
            isPending: true,
            currentUserEventId: "$mine-new",
          },
          {
            key: "❤️",
            count: 1,
            senderIds: [BOB_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      },
    ]);

    redact.resolve(sent("$redaction"));
    await operation;

    expect(timeline(internal)[0]?.reactions).toEqual([
      {
        key: "👍",
        count: 3,
        senderIds: [ALICE_ID, BOB_ID, CURRENT_USER_ID],
        hasCurrentUser: true,
        isPending: false,
        currentUserEventId: "$mine-new",
      },
      {
        key: "❤️",
        count: 1,
        senderIds: [BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
    ]);
  });

  it("restores only the targeted own reaction when its removal fails", async () => {
    const redact = deferred<SendMessageResult>();
    const controller = new DelimaController();
    const internal = install(
      controller,
      { redactMessage: vi.fn(() => redact.promise) } as unknown as MatrixGateway,
      message("$target", {
        reactions: [
          {
            key: "👍",
            count: 2,
            senderIds: [ALICE_ID, CURRENT_USER_ID],
            hasCurrentUser: true,
            isPending: false,
            currentUserEventId: "$mine-original",
          },
        ],
      }),
    );

    const operation = controller.actions.onToggleReaction!(
      ROOM_ID,
      "$target",
      "👍",
    );
    const rejection = expect(operation).rejects.toThrow("redaction failed");
    const optimistic = timeline(internal)[0]!;
    upsertConcurrently(internal, [
      {
        ...optimistic,
        reactions: [
          {
            key: "👍",
            count: 2,
            senderIds: [ALICE_ID, BOB_ID],
            hasCurrentUser: false,
            isPending: true,
          },
          {
            key: "❤️",
            count: 1,
            senderIds: [BOB_ID],
            hasCurrentUser: false,
            isPending: false,
          },
        ],
      },
      message("$concurrent"),
    ]);

    redact.reject(new Error("redaction failed"));
    await rejection;

    const latest = timeline(internal);
    expect(latest.map(({ id }) => id)).toEqual(["$target", "$concurrent"]);
    expect(latest[0]?.reactions).toEqual([
      {
        key: "👍",
        count: 3,
        senderIds: [ALICE_ID, BOB_ID, CURRENT_USER_ID],
        hasCurrentUser: true,
        isPending: false,
        currentUserEventId: "$mine-original",
      },
      {
        key: "❤️",
        count: 1,
        senderIds: [BOB_ID],
        hasCurrentUser: false,
        isPending: false,
      },
    ]);
  });
});

describe("DelimaController incoming device verification", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  it("projects pending request metadata into settings and removes it on clear", () => {
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.session = session;
    internal.gateway = { cryptoState: "ready" } as unknown as MatrixGateway;

    internal.handleGatewayEvent({
      type: "incoming-device-verification",
      request: { deviceId: "MY-LAPTOP" },
    });

    expect(internal.currentSettings(true).security.pendingDeviceVerification).toEqual({
      deviceId: "MY-LAPTOP",
    });

    internal.handleGatewayEvent({
      type: "incoming-device-verification",
      request: null,
    });

    expect(internal.currentSettings(true).security.pendingDeviceVerification).toBeUndefined();
  });
});

describe("DelimaController encrypted timeline cache policy", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  it("never caches an optimistic body after a room enables encryption", async () => {
    const putTimeline = vi.fn(async () => undefined);
    const deleteTimeline = vi.fn(async () => undefined);
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.session = session;
    internal.gateway = {
      sendMessage: vi.fn(async () => sent("$encrypted-send")),
    } as unknown as MatrixGateway;
    internal.storage = {
      putConversations: vi.fn(async () => undefined),
      putTimeline,
      deleteTimeline,
      deleteDraft: vi.fn(async () => undefined),
    } as unknown as DelimaStorage;

    const baseConversation: Conversation = {
      id: ROOM_ID,
      name: "Transitioning room",
      participantNames: ["Alice"],
      membership: "joined",
      isEncrypted: false,
      encryptionState: "unencrypted",
      isMuted: false,
      unreadCount: 0,
      mentionCount: 0,
      hasDraft: false,
      hasFailedSend: false,
    };
    internal.handleGatewayEvent({
      type: "conversation",
      conversation: baseConversation,
    });
    internal.handleGatewayEvent({
      type: "conversation",
      conversation: { ...baseConversation, isEncrypted: true },
    });
    // A stale/downgraded room snapshot must not reverse the decision.
    internal.handleGatewayEvent({
      type: "conversation",
      conversation: baseConversation,
    });

    controller.actions.onSendMessage(ROOM_ID, "encrypted optimistic body");

    await vi.waitFor(() => expect(deleteTimeline).toHaveBeenCalled());
    expect(putTimeline).not.toHaveBeenCalled();
    expect(internal.conversations.find(({ id }) => id === ROOM_ID)?.isEncrypted)
      .toBe(true);
  });

  it("purges bodies and previews until encryption is affirmatively clear", async () => {
    const putConversations = vi.fn(async () => undefined);
    const putTimeline = vi.fn(async () => undefined);
    const deleteTimeline = vi.fn(async () => undefined);
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.session = session;
    internal.storage = {
      putConversations,
      putTimeline,
      deleteTimeline,
    } as unknown as DelimaStorage;
    const unresolved: Conversation = {
      id: ROOM_ID,
      name: "Resolving security",
      participantNames: ["Alice"],
      membership: "joined",
      isEncrypted: false,
      encryptionState: "unknown",
      isMuted: false,
      lastMessagePreview: "decrypted preview",
      unreadCount: 0,
      mentionCount: 0,
      hasDraft: false,
      hasFailedSend: false,
    };

    internal.handleGatewayEvent({
      type: "conversation",
      conversation: unresolved,
    });
    internal.handleGatewayEvent({
      type: "messages",
      roomId: ROOM_ID,
      messages: [message("$possibly-secure")],
      mode: "replace",
    });

    await vi.waitFor(() => expect(deleteTimeline).toHaveBeenCalled());
    expect(putTimeline).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(putConversations).toHaveBeenCalled());
    expect(putConversations).toHaveBeenCalledWith(
      session.id,
      [expect.not.objectContaining({ lastMessagePreview: expect.anything() })],
    );
  });
});
