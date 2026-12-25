import { describe, expect, it, vi } from "vitest";
import type { MatrixEncryptedFile } from "@/src/domain/media";
import { MatrixEventDeduplicator } from "@/src/matrix/deduplicator";
import {
  createMatrixConversation,
  downloadMatrixAttachment,
  editMatrixMessage,
  inviteMatrixUser,
  normalizeClientEvent,
  paginateRoom,
  readBoundedResponseBody,
  redactMatrixEvent,
  searchMatrixUsers,
  sendMatrixAttachment,
  sendMatrixMessage,
  sendMatrixReadReceipt,
  sendMatrixReaction,
  sendMatrixTyping,
  setMatrixRoomMuted,
  setMatrixRoomNotificationMode,
  timelineForRoom,
  updateMatrixInvitation,
} from "@/src/matrix/operations";
import type {
  MatrixSdkClient,
  MatrixSdkCryptoApi,
  MatrixSdkEvent,
  MatrixSdkRoom,
} from "@/src/matrix/sdk-types";
import type { MatrixSession } from "@/src/matrix/types";

const ROOM_ID = "!room:example.test";

function event(eventId = "$target"): MatrixSdkEvent {
  return {
    status: null,
    getId: () => eventId,
    getSender: () => "@alice:example.test",
    getRoomId: () => ROOM_ID,
    getTs: () => 100,
    getType: () => "m.room.message",
    getWireType: () => "m.room.message",
    getContent: () => ({ msgtype: "m.text", body: "Original" }),
    getOriginalContent: () => ({ msgtype: "m.text", body: "Original" }),
    getUnsigned: () => ({}),
    isEncrypted: () => false,
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getClearContent: () => null,
  };
}

function room(
  encrypted = false,
  events: MatrixSdkEvent[] = [event()],
): MatrixSdkRoom {
  return {
    roomId: ROOM_ID,
    name: "Project",
    getMembers: () => [],
    getMyMembership: () => "join",
    getLiveTimeline: () => ({ getEvents: () => events }),
    findEventById: (eventId) =>
      events.find((candidate) => candidate.getId() === eventId),
    hasEncryptionStateEvent: () => encrypted,
  };
}

function clientFor(
  testRoom: MatrixSdkRoom = room(),
  overrides: Partial<MatrixSdkClient> = {},
): MatrixSdkClient {
  return {
    on: vi.fn(),
    off: vi.fn(),
    startClient: vi.fn(),
    stopClient: vi.fn(),
    getUserId: () => "@alice:example.test",
    getRooms: () => [testRoom],
    getRoom: (roomId) => (roomId === testRoom.roomId ? testRoom : null),
    ...overrides,
  };
}

const session: MatrixSession = {
  id: "session",
  serverUrl: "https://example.test",
  userId: "@alice:example.test",
  deviceId: "DEVICE",
  accessToken: "access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

describe("Stage 2 Matrix relation operations", () => {
  it("projects a compact Teams-style receipt only beneath the newest sent message each person read", () => {
    const sent = (eventId: string, timestamp: number): MatrixSdkEvent => ({
      ...event(eventId),
      getSender: () => "@alice:example.test",
      getTs: () => timestamp,
    });
    const events = [sent("$older", 100), sent("$newer", 200)];
    const testRoom: MatrixSdkRoom = {
      ...room(false, events),
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        { userId: "@bob:example.test", name: "Bob", membership: "join" },
        { userId: "@cora:example.test", name: "Cora", membership: "join" },
      ],
      hasUserReadEvent: (userId, eventId) =>
        (userId === "@bob:example.test" && eventId === "$newer") ||
        (userId === "@cora:example.test" && eventId === "$older"),
      getLastUnthreadedReceiptFor: (userId) =>
        userId === "@bob:example.test" ? { ts: 2_500 } : undefined,
    };

    const timeline = timelineForRoom(
      clientFor(testRoom),
      session,
      ROOM_ID,
      new MatrixEventDeduplicator(),
    );

    expect(timeline.find((message) => message.eventId === "$older")?.readBy).toEqual([
      { userId: "@cora:example.test", name: "Cora" },
    ]);
    expect(timeline.find((message) => message.eventId === "$newer")?.readBy).toEqual([
      { userId: "@bob:example.test", name: "Bob", readAt: 2_500 },
    ]);
  });

  it("removes ignored historical messages, reactions, reply quotes, and public receipts", () => {
    const BLOCKED = "@blocked:example.test";
    const ALLOWED = "@allowed:example.test";
    const timelineEvent = (
      eventId: string,
      type: string,
      content: Record<string, unknown>,
      senderId: string,
      timestamp: number,
    ): MatrixSdkEvent => ({
      ...event(eventId),
      getSender: () => senderId,
      getTs: () => timestamp,
      getType: () => type,
      getWireType: () => type,
      getContent: () => content,
      getOriginalContent: () => content,
    });
    const events = [
      timelineEvent(
        "$blocked-parent",
        "m.room.message",
        { msgtype: "m.text", body: "Blocked historical secret" },
        BLOCKED,
        50,
      ),
      timelineEvent(
        "$allowed-target",
        "m.room.message",
        { msgtype: "m.text", body: "Allowed target" },
        ALLOWED,
        100,
      ),
      timelineEvent(
        "$own",
        "m.room.message",
        { msgtype: "m.text", body: "My update" },
        session.userId,
        150,
      ),
      timelineEvent(
        "$blocked-reaction",
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$allowed-target",
            key: "👍",
          },
        },
        BLOCKED,
        175,
      ),
      timelineEvent(
        "$allowed-reaction",
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$allowed-target",
            key: "👍",
          },
        },
        ALLOWED,
        180,
      ),
      timelineEvent(
        "$allowed-reply",
        "m.room.message",
        {
          msgtype: "m.text",
          body: "> <@blocked:example.test> Blocked historical secret\n\nAllowed reply",
          "m.relates_to": {
            "m.in_reply_to": { event_id: "$blocked-parent" },
          },
        },
        ALLOWED,
        200,
      ),
    ];
    const testRoom: MatrixSdkRoom = {
      ...room(false, events),
      getJoinedMembers: () => [
        { userId: session.userId, name: "Alice", membership: "join" },
        { userId: BLOCKED, name: "Blocked Person", membership: "join" },
        { userId: ALLOWED, name: "Allowed Person", membership: "join" },
      ],
      getMember: (userId) =>
        userId === BLOCKED
          ? { userId, name: "Blocked Person", membership: "join" }
          : userId === ALLOWED
            ? { userId, name: "Allowed Person", membership: "join" }
            : { userId, name: "Alice", membership: "join" },
      hasUserReadEvent: (userId, eventId) =>
        eventId === "$own" && (userId === BLOCKED || userId === ALLOWED),
    };

    const timeline = timelineForRoom(
      clientFor(testRoom, { getIgnoredUsers: () => [BLOCKED] }),
      session,
      ROOM_ID,
      new MatrixEventDeduplicator(),
    );

    expect(timeline.map(({ eventId }) => eventId)).toEqual([
      "$allowed-target",
      "$own",
      "$allowed-reply",
    ]);
    expect(
      timeline.find(({ eventId }) => eventId === "$allowed-target")?.reactions,
    ).toEqual([
      {
        key: "👍",
        count: 1,
        senderIds: [ALLOWED],
        hasCurrentUser: false,
        isPending: false,
      },
    ]);
    expect(timeline.find(({ eventId }) => eventId === "$own")?.readBy).toEqual([
      { userId: ALLOWED, name: "Allowed Person" },
    ]);
    expect(
      timeline.find(({ eventId }) => eventId === "$allowed-reply")?.reply,
    ).toEqual({
      targetEventId: "$blocked-parent",
      state: "unavailable",
      preview: "Original message unavailable",
      canJumpToEvent: false,
    });
  });

  it("still applies an ignored moderator's redaction without exposing its event", () => {
    const BLOCKED = "@blocked:example.test";
    const target = event("$target");
    const redaction: MatrixSdkEvent = {
      ...event("$redaction"),
      getSender: () => BLOCKED,
      getType: () => "m.room.redaction",
      getWireType: () => "m.room.redaction",
      getContent: () => ({ redacts: "$target" }),
      getOriginalContent: () => ({ redacts: "$target" }),
      getAssociatedId: () => "$target",
    };
    const testRoom = room(false, [target, redaction]);

    const timeline = timelineForRoom(
      clientFor(testRoom, { getIgnoredUsers: () => [BLOCKED] }),
      session,
      ROOM_ID,
      new MatrixEventDeduplicator(),
    );

    expect(timeline).toEqual([
      expect.objectContaining({
        eventId: "$target",
        kind: "redacted",
      }),
    ]);
    expect(timeline[0]?.body).toBeUndefined();
    expect(JSON.stringify(timeline)).not.toContain("Blocked");
  });

  it("sends bounded Matrix typing updates", async () => {
    const sendTyping = vi.fn(async () => undefined);
    const client = clientFor(room(), { sendTyping });

    await sendMatrixTyping(client, ROOM_ID, true);
    await sendMatrixTyping(client, ROOM_ID, false);

    expect(sendTyping).toHaveBeenNthCalledWith(1, ROOM_ID, true, 5_000);
    expect(sendTyping).toHaveBeenNthCalledWith(2, ROOM_ID, false, 0);
  });

  it("uses a private receipt without publishing a room read marker", async () => {
    const target = event("$target");
    const testRoom = room(false, [target]);
    const sendReadReceipt = vi.fn(async () => ({}));
    const setRoomReadMarkers = vi.fn(async () => ({}));
    const testClient = clientFor(testRoom, {
      sendReadReceipt,
      setRoomReadMarkers,
    });

    await sendMatrixReadReceipt(testClient, ROOM_ID, "$target", true);

    expect(sendReadReceipt).toHaveBeenCalledWith(target, "m.read.private", true);
    expect(setRoomReadMarkers).not.toHaveBeenCalled();
  });

  it("refuses to create or extend a conversation with an ignored account", async () => {
    const BLOCKED = "@blocked:example.test";
    const createRoom = vi.fn(async () => ({ room_id: "!new:example.test" }));
    const invite = vi.fn(async () => ({}));
    const testClient = clientFor(room(), {
      getIgnoredUsers: () => [BLOCKED],
      createRoom,
      invite,
    });

    await expect(
      createMatrixConversation(testClient, {
        inviteUserIds: [BLOCKED],
        direct: true,
        encrypted: true,
      }),
    ).rejects.toMatchObject({ code: "privacy-blocked" });
    await expect(
      inviteMatrixUser(testClient, ROOM_ID, ` ${BLOCKED} `),
    ).rejects.toMatchObject({ code: "privacy-blocked" });

    expect(createRoom).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
  });

  it("projects relation events into a clean visible room timeline", () => {
    const timelineEvent = (
      eventId: string,
      type: string,
      content: Record<string, unknown>,
      senderId: string,
      timestamp: number,
    ): MatrixSdkEvent => ({
      ...event(eventId),
      getId: () => eventId,
      getSender: () => senderId,
      getTs: () => timestamp,
      getType: () => type,
      getWireType: () => type,
      getContent: () => content,
      getOriginalContent: () => content,
    });
    const events = [
      timelineEvent(
        "$target",
        "m.room.message",
        { msgtype: "m.text", body: "Original" },
        "@alice:example.test",
        100,
      ),
      timelineEvent(
        "$edit",
        "m.room.message",
        {
          msgtype: "m.text",
          body: "* Edited",
          "m.new_content": { msgtype: "m.text", body: "Edited" },
          "m.relates_to": { rel_type: "m.replace", event_id: "$target" },
        },
        "@alice:example.test",
        200,
      ),
      timelineEvent(
        "$reaction",
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$target",
            key: "👍",
          },
        },
        "@alice:example.test",
        300,
      ),
      timelineEvent(
        "$reply",
        "m.room.message",
        {
          msgtype: "m.text",
          body: "> <@alice:example.test> Edited\n\nLooks good",
          "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
        },
        "@bob:example.test",
        400,
      ),
    ];
    const sdkClient = clientFor(room(false, events), {
      getPushActionsForEvent: () => ({ notify: true, tweaks: {} }),
    });

    const timeline = timelineForRoom(
      sdkClient,
      {
        id: "session",
        serverUrl: "https://example.test",
        userId: "@alice:example.test",
        deviceId: "DEVICE",
        accessToken: "token",
        createdAt: 1,
        lastUsedAt: 1,
      },
      ROOM_ID,
      new MatrixEventDeduplicator(),
    );

    expect(timeline).toHaveLength(2);
    expect(timeline[0]).toMatchObject({
      eventId: "$target",
      body: "Edited",
      isEdited: true,
      isNotifiable: true,
      reactions: [
        {
          key: "👍",
          count: 1,
          hasCurrentUser: true,
          currentUserEventId: "$reaction",
        },
      ],
    });
    expect(timeline[1]).toMatchObject({
      eventId: "$reply",
      body: "Looks good",
      reply: {
        targetEventId: "$target",
        state: "available",
        preview: "Edited",
      },
    });
  });

  it("sends intentional room mentions once, excluding blocked people, self and quoted users", async () => {
    const sendEvent = vi.fn(async () => ({ event_id: "$mention" }));
    const testRoom = room();
    testRoom.getMember = (userId) => ({
      userId, name: "Maya <Chen>", membership: userId === "@left:example.test" ? "leave" : "join",
    });
    const client = clientFor(testRoom, { sendEvent, getIgnoredUsers: () => ["@blocked:example.test"] });
    const body = "<hello> @maya:example.test, @maya:example.test\n@blocked:example.test @alice:example.test @left:example.test";
    await sendMatrixMessage(client, {
      roomId: ROOM_ID, body,
      replyTo: { senderId: "@bob:example.test", eventId: "$original", body: "@other:example.test" },
    }, "txn-mention");
    expect(sendEvent).toHaveBeenCalledWith(ROOM_ID, "m.room.message", expect.objectContaining({
      "m.mentions": { user_ids: ["@maya:example.test"] },
      format: "org.matrix.custom.html",
      formatted_body: expect.stringContaining('&lt;hello&gt; <a href="https://matrix.to/#/%40maya%3Aexample.test">@Maya &lt;Chen&gt;</a>'),
    }), "txn-mention");
  });

  it("sends spec-shaped reply fallback and reply metadata", async () => {
    const sendEvent = vi.fn(async () => ({ event_id: "$reply" }));
    const client = clientFor(room(), { sendEvent });

    await expect(
      sendMatrixMessage(
        client,
        {
          roomId: ROOM_ID,
          body: "My answer",
          replyTo: {
            eventId: "$target",
            senderId: "@bob:example.test",
            body: "Line one\nLine two",
          },
        },
        "txn-reply",
      ),
    ).resolves.toEqual({ eventId: "$reply", transactionId: "txn-reply" });
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      {
        msgtype: "m.text",
        body:
          "> <@bob:example.test> Line one\n> <@bob:example.test> Line two\n\nMy answer",
        "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
      },
      "txn-reply",
    );
  });

  it("sends edits, reactions, and trimmed redaction reasons", async () => {
    const sendEvent = vi
      .fn()
      .mockResolvedValueOnce({ event_id: "$edit" })
      .mockResolvedValueOnce({ event_id: "$reaction" });
    const redactEvent = vi.fn(async () => ({ event_id: "$redaction" }));
    const client = clientFor(room(), { sendEvent, redactEvent });

    await editMatrixMessage(
      client,
      { roomId: ROOM_ID, eventId: "$target", body: "  Updated  " },
      "txn-edit",
    );
    await sendMatrixReaction(
      client,
      { roomId: ROOM_ID, eventId: "$target", key: "  👍  " },
      "txn-reaction",
    );
    await redactMatrixEvent(
      client,
      { roomId: ROOM_ID, eventId: "$target", reason: "  duplicate  " },
      "txn-redact",
    );

    expect(sendEvent.mock.calls[0]).toEqual([
      ROOM_ID,
      "m.room.message",
      {
        msgtype: "m.text",
        body: "* Updated",
        "m.new_content": { msgtype: "m.text", body: "Updated" },
        "m.relates_to": { rel_type: "m.replace", event_id: "$target" },
      },
      "txn-edit",
    ]);
    expect(sendEvent.mock.calls[1]).toEqual([
      ROOM_ID,
      "m.reaction",
      {
        "m.relates_to": {
          rel_type: "m.annotation",
          event_id: "$target",
          key: "👍",
        },
      },
      "txn-reaction",
    ]);
    expect(redactEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "$target",
      "txn-redact",
      { reason: "duplicate" },
    );
  });

  it("rejects empty edits, invalid reactions, and unloaded targets before sending", async () => {
    const sendEvent = vi.fn(async () => ({ event_id: "$sent" }));
    const client = clientFor(room(false, []), { sendEvent });

    await expect(
      editMatrixMessage(
        client,
        { roomId: ROOM_ID, eventId: "$missing", body: "  " },
        "txn",
      ),
    ).rejects.toMatchObject({ code: "invalid-message" });
    await expect(
      sendMatrixReaction(
        client,
        { roomId: ROOM_ID, eventId: "$missing", key: "x".repeat(65) },
        "txn",
      ),
    ).rejects.toMatchObject({ code: "invalid-message" });
    await expect(
      sendMatrixReaction(
        client,
        { roomId: ROOM_ID, eventId: "$missing", key: "👍" },
        "txn",
      ),
    ).rejects.toMatchObject({ code: "event-not-found" });
    expect(sendEvent).not.toHaveBeenCalled();
  });
});

describe("Matrix historical timeline operations", () => {
  it("decrypts a newly paginated page with bounded concurrency", async () => {
    let active = 0;
    let maximumActive = 0;
    const clear = new Map<string, boolean>();
    const historical = Array.from({ length: 9 }, (_, index) => {
      const eventId = `$old-${index}`;
      clear.set(eventId, false);
      return {
        ...event(eventId),
        getTs: () => index,
        getType: () =>
          clear.get(eventId) ? "m.room.message" : "m.room.encrypted",
        getWireType: () => "m.room.encrypted",
        getContent: () =>
          clear.get(eventId)
            ? { msgtype: "m.text", body: `History ${index}` }
            : { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "opaque" },
        getOriginalContent: () => ({
          algorithm: "m.megolm.v1.aes-sha2",
          ciphertext: "opaque",
        }),
        isEncrypted: () => true,
        getClearContent: () =>
          clear.get(eventId)
            ? { msgtype: "m.text", body: `History ${index}` }
            : null,
      } satisfies MatrixSdkEvent;
    });
    const events: MatrixSdkEvent[] = [];
    const testRoom = room(false, events);
    const decryptEventIfNeeded = vi.fn(async (matrixEvent: MatrixSdkEvent) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      clear.set(matrixEvent.getId()!, true);
      active -= 1;
    });
    const client = clientFor(testRoom, {
      decryptEventIfNeeded,
      paginateEventTimeline: vi.fn(async () => {
        events.unshift(...historical);
        return false;
      }),
    });

    const page = await paginateRoom(
      client,
      session,
      ROOM_ID,
      100,
      new MatrixEventDeduplicator(),
    );

    expect(decryptEventIfNeeded).toHaveBeenCalledTimes(9);
    expect(maximumActive).toBeGreaterThan(1);
    expect(maximumActive).toBeLessThanOrEqual(4);
    expect(page.messages).toHaveLength(9);
    expect(page.messages.every(({ kind }) => kind === "text")).toBe(true);
  });

  it("refreshes a newer reply when its target arrives on an older page", async () => {
    const target = {
      ...event("$target"),
      getTs: () => 10,
      getContent: () => ({ msgtype: "m.text", body: "Old target" }),
      getOriginalContent: () => ({ msgtype: "m.text", body: "Old target" }),
    } satisfies MatrixSdkEvent;
    const reply = {
      ...event("$reply"),
      getTs: () => 20,
      getContent: () => ({
        msgtype: "m.text",
        body: "> <@alice:example.test> Old target\n\nReply",
        "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
      }),
      getOriginalContent: () => ({
        msgtype: "m.text",
        body: "> <@alice:example.test> Old target\n\nReply",
        "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
      }),
    } satisfies MatrixSdkEvent;
    const events: MatrixSdkEvent[] = [reply];
    const client = clientFor(room(false, events), {
      paginateEventTimeline: vi.fn(async () => {
        events.unshift(target);
        return false;
      }),
    });

    const page = await paginateRoom(
      client,
      session,
      ROOM_ID,
      100,
      new MatrixEventDeduplicator(),
    );

    expect(page.messages.find(({ eventId }) => eventId === "$reply")?.reply)
      .toMatchObject({
        targetEventId: "$target",
        state: "available",
        preview: "Old target",
        canJumpToEvent: true,
      });
  });

  it("reclassifies proven pre-encryption media when history reaches the beginning", async () => {
    const legacyAttachment = {
      ...event("$legacy-media"),
      getTs: () => 10,
      getContent: () => ({
        msgtype: "m.file",
        body: "legacy.txt",
        url: "mxc://example.test/legacy",
        info: { mimetype: "text/plain", size: 6 },
      }),
      getOriginalContent: () => ({
        msgtype: "m.file",
        body: "legacy.txt",
        url: "mxc://example.test/legacy",
        info: { mimetype: "text/plain", size: 6 },
      }),
    } satisfies MatrixSdkEvent;
    const encryptionTransition = {
      ...event("$encryption-start"),
      getTs: () => 20,
      getType: () => "m.room.encryption",
      getWireType: () => "m.room.encryption",
      getContent: () => ({ algorithm: "m.megolm.v1.aes-sha2" }),
      getOriginalContent: () => ({ algorithm: "m.megolm.v1.aes-sha2" }),
    } satisfies MatrixSdkEvent;
    const older = {
      ...event("$room-created"),
      getTs: () => 1,
      getType: () => "m.room.create",
      getWireType: () => "m.room.create",
      getContent: () => ({ creator: "@alice:example.test" }),
      getOriginalContent: () => ({ creator: "@alice:example.test" }),
    } satisfies MatrixSdkEvent;
    const events: MatrixSdkEvent[] = [legacyAttachment, encryptionTransition];
    let backwardToken: string | null = "older-page";
    const timeline = {
      getEvents: () => events,
      getPaginationToken: () => backwardToken,
    };
    const testRoom: MatrixSdkRoom = {
      ...room(true, events),
      getLiveTimeline: () => timeline,
    };
    const client = clientFor(testRoom, {
      paginateEventTimeline: vi.fn(async () => {
        events.unshift(older);
        backwardToken = null;
        return false;
      }),
    });
    const deduplicator = new MatrixEventDeduplicator();

    expect(
      timelineForRoom(client, session, ROOM_ID, deduplicator)[0]?.attachment
        ?.encryptionProvenance,
    ).toBe("unexpected-clear-event");

    const complete = await paginateRoom(
      client,
      session,
      ROOM_ID,
      100,
      deduplicator,
    );
    expect(
      complete.messages.find(({ eventId }) => eventId === "$legacy-media")
        ?.attachment?.encryptionProvenance,
    ).toBe("pre-encryption-event");
  });

  it("keeps many relation-heavy history pages within deterministic normalization bounds", async () => {
    const historicalEvent = (
      eventId: string,
      type: string,
      content: Record<string, unknown>,
      timestamp: number,
      senderId = "@alice:example.test",
      associatedId?: string,
    ): MatrixSdkEvent => ({
      ...event(eventId),
      getId: () => eventId,
      getSender: () => senderId,
      getTs: () => timestamp,
      getType: () => type,
      getWireType: () => type,
      getContent: () => content,
      getOriginalContent: () => content,
      ...(associatedId ? { getAssociatedId: () => associatedId } : {}),
    });
    const pageCount = 8;
    const messagesPerPage = 16;
    const pages = Array.from({ length: pageCount }, (_, pageIndex) => {
      const page: MatrixSdkEvent[] = [];
      const baseTimestamp = 1_000_000 - pageIndex * 10_000;
      for (let index = 0; index < messagesPerPage; index += 1) {
        const targetId = `$history-${pageIndex}-${index}`;
        const editId = `$history-edit-${pageIndex}-${index}`;
        const reactionId = `$history-reaction-${pageIndex}-${index}`;
        page.push(
          historicalEvent(
            targetId,
            "m.room.message",
            { msgtype: "m.text", body: `Original ${pageIndex}/${index}` },
            baseTimestamp + index * 10,
          ),
          historicalEvent(
            editId,
            "m.room.message",
            {
              msgtype: "m.text",
              body: `* Edited ${pageIndex}/${index}`,
              "m.new_content": {
                msgtype: "m.text",
                body: `Edited ${pageIndex}/${index}`,
              },
              "m.relates_to": {
                rel_type: "m.replace",
                event_id: targetId,
              },
            },
            baseTimestamp + index * 10 + 1,
          ),
          historicalEvent(
            reactionId,
            "m.reaction",
            {
              "m.relates_to": {
                rel_type: "m.annotation",
                event_id: targetId,
                key: "👍",
              },
            },
            baseTimestamp + index * 10 + 2,
            "@bob:example.test",
          ),
          historicalEvent(
            `$history-reply-${pageIndex}-${index}`,
            "m.room.message",
            {
              msgtype: "m.text",
              body: `Reply ${pageIndex}/${index}`,
              "m.relates_to": {
                "m.in_reply_to": { event_id: targetId },
              },
            },
            baseTimestamp + index * 10 + 3,
            "@bob:example.test",
          ),
        );
        if (index % 2 === 0) {
          page.push(
            historicalEvent(
              `$history-redaction-${pageIndex}-${index}`,
              "m.room.redaction",
              {},
              baseTimestamp + index * 10 + 4,
              "@bob:example.test",
              reactionId,
            ),
          );
        }
      }
      return page;
    });
    pages[0]?.push(
      historicalEvent(
        "$cross-page-reply",
        "m.room.message",
        {
          msgtype: "m.text",
          body: "Cross-page reply",
          "m.relates_to": {
            "m.in_reply_to": { event_id: "$cross-page-target" },
          },
        },
        1_100_000,
        "@bob:example.test",
      ),
      historicalEvent(
        "$cross-page-edit",
        "m.room.message",
        {
          msgtype: "m.text",
          body: "* Cross-page edited",
          "m.new_content": {
            msgtype: "m.text",
            body: "Cross-page edited",
          },
          "m.relates_to": {
            rel_type: "m.replace",
            event_id: "$cross-page-target",
          },
        },
        1_100_001,
      ),
      historicalEvent(
        "$cross-page-reaction",
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$cross-page-target",
            key: "🚀",
          },
        },
        1_100_002,
        "@bob:example.test",
      ),
    );
    pages.at(-1)?.unshift(
      historicalEvent(
        "$cross-page-target",
        "m.room.message",
        { msgtype: "m.text", body: "Cross-page original" },
        1,
      ),
    );

    const events: MatrixSdkEvent[] = [];
    const avatarReads = vi.fn(() => null);
    const testRoom: MatrixSdkRoom = {
      ...room(false, events),
      getMember: (userId) => ({
        userId,
        name: userId.startsWith("@bob") ? "Bob" : "Alice",
        getAvatarUrl: avatarReads,
      }),
    };
    let pageCursor = 0;
    const client = clientFor(testRoom, {
      paginateEventTimeline: vi.fn(async () => {
        const nextPage = pages[pageCursor];
        if (!nextPage) return false;
        pageCursor += 1;
        events.unshift(...nextPage);
        return pageCursor < pages.length;
      }),
    });
    const deduplicator = new MatrixEventDeduplicator();
    let lastPage;
    for (let index = 0; index < pageCount; index += 1) {
      lastPage = await paginateRoom(
        client,
        session,
        ROOM_ID,
        100,
        deduplicator,
      );
    }

    const expectedVisibleEvents =
      pageCount * messagesPerPage * 2 + 2;
    // getAvatarUrl is reached only by full message normalization. Without the
    // event projection cache this count grows with every cumulative page.
    expect(avatarReads).toHaveBeenCalledTimes(expectedVisibleEvents);
    expect(lastPage?.messages).toHaveLength(expectedVisibleEvents);
    expect(
      lastPage?.messages.find(
        ({ eventId }) => eventId === "$cross-page-target",
      ),
    ).toMatchObject({
      body: "Cross-page edited",
      isEdited: true,
      reactions: [{ key: "🚀", count: 1 }],
    });
    expect(
      lastPage?.messages.find(
        ({ eventId }) => eventId === "$cross-page-reply",
      )?.reply,
    ).toMatchObject({
      targetEventId: "$cross-page-target",
      state: "available",
      preview: "Cross-page edited",
      canJumpToEvent: true,
    });
  });
});

describe("Stage 2 Matrix attachment operations", () => {
  function streamingResponse(
    chunks: readonly Uint8Array[],
    headers?: HeadersInit,
  ): { response: Response; cancel: ReturnType<typeof vi.fn> } {
    let index = 0;
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          const chunk = chunks[index];
          if (chunk) {
            index += 1;
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
        cancel,
      }),
      { status: 200, headers },
    );
    return { response, cancel };
  }

  function overflowingResponse(
    headers?: HeadersInit,
  ): { response: Response; cancel: ReturnType<typeof vi.fn> } {
    const cancel = vi.fn();
    const chunk = new Uint8Array([1, 2, 3]);
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(chunk);
        },
        cancel,
      }),
      { status: 200, headers },
    );
    return { response, cancel };
  }

  it("enforces the streamed limit when Content-Length is omitted", async () => {
    const { response, cancel } = overflowingResponse();

    await expect(readBoundedResponseBody(response, 5)).rejects.toMatchObject({
      code: "media-invalid",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not trust a falsified smaller Content-Length", async () => {
    const { response, cancel } = overflowingResponse({ "content-length": "1" });

    await expect(readBoundedResponseBody(response, 5)).rejects.toMatchObject({
      code: "media-invalid",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels immediately when a streamed chunk crosses the byte limit", async () => {
    const { response, cancel } = overflowingResponse({ "content-length": "2" });

    await expect(readBoundedResponseBody(response, 2)).rejects.toMatchObject({
      code: "media-invalid",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("accepts a streamed response exactly at the byte boundary", async () => {
    const { response, cancel } = streamingResponse(
      [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])],
      { "content-length": "5" },
    );

    await expect(readBoundedResponseBody(response, 5)).resolves.toEqual(
      new Uint8Array([1, 2, 3, 4, 5]),
    );
    expect(cancel).not.toHaveBeenCalled();
  });

  it("downloads from the bounded stream without calling Response.blob", async () => {
    const { response } = streamingResponse([
      new TextEncoder().encode("streamed attachment"),
    ]);
    const blob = vi.spyOn(response, "blob");
    const client = clientFor(room(false), {
      mxcUrlToHttp: () => "https://example.test/media",
    });

    const downloaded = await downloadMatrixAttachment(
      client,
      {
        roomId: ROOM_ID,
        attachment: {
          kind: "file",
          name: "streamed.txt",
          mimeType: "text/plain",
          mxcUrl: "mxc://example.test/streamed",
        },
      },
      vi.fn(async () => response),
    );

    expect(await downloaded.text()).toBe("streamed attachment");
    expect(blob).not.toHaveBeenCalled();
  });

  it("cancels an already-aborted stream and preserves transfer error mapping", async () => {
    const { response, cancel } = overflowingResponse();
    const abortController = new AbortController();
    abortController.abort(new DOMException("private abort detail", "AbortError"));
    const client = clientFor(room(false), {
      mxcUrlToHttp: () => "https://example.test/media",
    });

    await expect(
      downloadMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "cancelled.bin",
            mimeType: "application/octet-stream",
            mxcUrl: "mxc://example.test/cancelled",
          },
          signal: abortController.signal,
        },
        vi.fn(async () => response),
      ),
    ).rejects.toMatchObject({
      code: "media-failed",
      message: "The attachment could not be transferred. Try again.",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("revalidates MIME type and media kind at the Matrix boundary", async () => {
    const uploadContent = vi.fn();
    const sendEvent = vi.fn();
    const client = clientFor(room(false), { uploadContent, sendEvent });

    await expect(
      sendMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          file: new Blob(["<script>bad()</script>"], { type: "text/html" }),
          name: "report.html",
          mimeType: "text/html",
          kind: "file",
        },
        "txn-active",
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });

    await expect(
      sendMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          file: new Blob(["not an image"], { type: "text/plain" }),
          name: "photo.png",
          mimeType: "image/png",
          kind: "image",
        },
        "txn-mismatch",
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });

    expect(uploadContent).not.toHaveBeenCalled();
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("uploads unencrypted media with a safe filename and reports progress", async () => {
    const progress = vi.fn();
    const uploadContent = vi.fn(async (_blob, options) => {
      options?.progressHandler?.({ loaded: 5, total: 5 });
      return { content_uri: "mxc://example.test/file" };
    });
    const sendEvent = vi.fn(async () => ({ event_id: "$file" }));
    const client = clientFor(room(false), { uploadContent, sendEvent });
    const blob = new Blob(["hello"], { type: "text/plain" });

    await expect(
      sendMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          file: blob,
          name: "../../ report.txt",
          mimeType: "text/plain",
          kind: "file",
          onProgress: progress,
        },
        "txn-file",
      ),
    ).resolves.toEqual({ eventId: "$file", transactionId: "txn-file" });

    expect(uploadContent).toHaveBeenCalledWith(blob, {
      name: "report.txt",
      type: "text/plain",
      includeFilename: true,
      abortController: undefined,
      progressHandler: expect.any(Function),
    });
    expect(progress).toHaveBeenCalledWith(5, 5);
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      {
        msgtype: "m.file",
        body: "report.txt",
        filename: "report.txt",
        info: { mimetype: "text/plain", size: 5 },
        url: "mxc://example.test/file",
      },
      "txn-file",
    );
  });

  it("rechecks privacy after upload and before sending an attachment event", async () => {
    const abortController = new AbortController();
    const sendEvent = vi.fn(async () => ({ event_id: "$must-not-send" }));
    const client = clientFor(room(false), {
      uploadContent: vi.fn(async () => ({
        content_uri: "mxc://example.test/uploaded-before-block",
      })),
      sendEvent,
    });

    await expect(
      sendMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          file: new Blob(["private"], { type: "text/plain" }),
          name: "private.txt",
          mimeType: "text/plain",
          kind: "file",
          abortController,
        },
        "txn-blocked-during-upload",
        () => abortController.abort(),
      ),
    ).rejects.toMatchObject({
      code: "media-failed",
      message: "The attachment upload was cancelled.",
    });
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("uses the crypto store's persistent room belief to prevent media downgrade", async () => {
    const isEncryptionEnabledInRoom = vi.fn(async () => true);
    const crypto = {
      isEncryptionEnabledInRoom,
    } as unknown as MatrixSdkCryptoApi;
    const uploadContent = vi.fn(async (body: XMLHttpRequestBodyInit) => {
      expect(body).toBeInstanceOf(Blob);
      expect((body as Blob).type).toBe("application/octet-stream");
      return { content_uri: "mxc://example.test/secure" };
    });
    const sendEvent = vi.fn(async () => ({ event_id: "$secure" }));
    const secureClient = clientFor(room(false), {
      getCrypto: () => crypto,
      uploadContent,
      sendEvent,
      mxcUrlToHttp: () => "https://example.test/media",
    });

    await sendMatrixAttachment(
      secureClient,
      {
        roomId: ROOM_ID,
        file: new Blob(["classified"], { type: "text/plain" }),
        name: "plan.txt",
        mimeType: "text/plain",
        kind: "file",
      },
      "txn-secure",
    );

    expect(isEncryptionEnabledInRoom).toHaveBeenCalledWith(ROOM_ID);
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      expect.objectContaining({ file: expect.any(Object) }),
      "txn-secure",
    );

    const fetcher = vi.fn();
    await expect(
      downloadMatrixAttachment(
        secureClient,
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "downgraded.txt",
            mimeType: "text/plain",
            mxcUrl: "mxc://example.test/plaintext",
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(
      downloadMatrixAttachment(
        secureClient,
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "stale-before-transition.txt",
            mimeType: "text/plain",
            mxcUrl: "mxc://example.test/stale-plaintext",
            encryptionProvenance: "unencrypted-room",
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });
    expect(fetcher).not.toHaveBeenCalled();

    const legacyFetcher = vi.fn(async () =>
      new Response(new TextEncoder().encode("legacy"), { status: 200 }),
    );
    const legacy = await downloadMatrixAttachment(
      secureClient,
      {
        roomId: ROOM_ID,
        attachment: {
          kind: "file",
          name: "before-encryption.txt",
          mimeType: "text/plain",
          mxcUrl: "mxc://example.test/legacy",
          encryptionProvenance: "pre-encryption-event",
        },
      },
      legacyFetcher,
    );
    expect(await legacy.text()).toBe("legacy");
    expect(legacyFetcher).toHaveBeenCalledTimes(1);
  });

  it("lets room state override a stale negative crypto belief for media", async () => {
    const crypto = {
      isEncryptionEnabledInRoom: vi.fn(async () => false),
    } as unknown as MatrixSdkCryptoApi;
    const uploadContent = vi.fn(async (body: XMLHttpRequestBodyInit) => {
      expect(body).toBeInstanceOf(Blob);
      expect((body as Blob).type).toBe("application/octet-stream");
      return { content_uri: "mxc://example.test/state-secure" };
    });
    const sendEvent = vi.fn(async () => ({ event_id: "$state-secure" }));
    const secureClient = clientFor(room(true), {
      getCrypto: () => crypto,
      uploadContent,
      sendEvent,
      mxcUrlToHttp: () => "https://example.test/media",
    });

    await sendMatrixAttachment(
      secureClient,
      {
        roomId: ROOM_ID,
        file: new Blob(["classified"], { type: "text/plain" }),
        name: "state-plan.txt",
        mimeType: "text/plain",
        kind: "file",
      },
      "txn-state-secure",
    );

    expect(crypto.isEncryptionEnabledInRoom).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      expect.objectContaining({ file: expect.any(Object) }),
      "txn-state-secure",
    );

    const fetcher = vi.fn();
    await expect(
      downloadMatrixAttachment(
        secureClient,
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "stale-clear.txt",
            mimeType: "text/plain",
            mxcUrl: "mxc://example.test/stale-clear",
            encryptionProvenance: "unencrypted-room",
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("encrypts media in encrypted rooms and decrypts authenticated downloads", async () => {
    let encryptedUpload: Blob | undefined;
    let sentFile: MatrixEncryptedFile | undefined;
    const uploadContent = vi.fn(async (body: XMLHttpRequestBodyInit, options) => {
      encryptedUpload = body as Blob;
      expect(options).toMatchObject({
        type: "application/octet-stream",
        includeFilename: false,
      });
      return { content_uri: "mxc://example.test/encrypted" };
    });
    const sendEvent = vi.fn(async (_roomId, _type, content) => {
      sentFile = content.file as MatrixEncryptedFile;
      return { event_id: "$image" };
    });
    const client = clientFor(room(true), {
      uploadContent,
      sendEvent,
      mxcUrlToHttp: vi.fn(() => "https://example.test/_matrix/media/v3/download/x/y"),
      getAccessToken: () => "private-access-token",
    });
    const original = new Blob(["secret image bytes"], { type: "image/png" });

    await sendMatrixAttachment(
      client,
      {
        roomId: ROOM_ID,
        file: original,
        name: "image.png",
        mimeType: "image/png",
        kind: "image",
        width: 640,
        height: 480,
      },
      "txn-image",
    );

    expect(encryptedUpload).toBeDefined();
    expect(encryptedUpload?.type).toBe("application/octet-stream");
    expect(sentFile).toMatchObject({
      url: "mxc://example.test/encrypted",
      key: { alg: "A256CTR", kty: "oct", ext: true },
      v: "v2",
    });
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      expect.objectContaining({
        msgtype: "m.image",
        info: { mimetype: "image/png", size: 18, w: 640, h: 480 },
        file: expect.any(Object),
      }),
      "txn-image",
    );

    const fetcher = vi.fn(async (_url, init) => {
      expect(init?.headers).toEqual({
        Authorization: "Bearer private-access-token",
      });
      return new Response(await encryptedUpload!.arrayBuffer(), { status: 200 });
    });
    const downloaded = await downloadMatrixAttachment(
      client,
      {
        roomId: ROOM_ID,
        attachment: {
          kind: "image",
          name: "image.png",
          mimeType: "image/png",
          encryptedFile: sentFile!,
        },
      },
      fetcher,
    );
    expect(downloaded.type).toBe("image/png");
    expect(await downloaded.text()).toBe("secret image bytes");
  });

  it("rejects invalid upload results, cancelled uploads, and unsafe downloads", async () => {
    const invalidClient = clientFor(room(false), {
      uploadContent: vi.fn(async () => ({ content_uri: "https://evil.test/file" })),
      sendEvent: vi.fn(async () => ({ event_id: "$never" })),
    });
    await expect(
      sendMatrixAttachment(
        invalidClient,
        {
          roomId: ROOM_ID,
          file: new Blob(["x"]),
          name: "x.txt",
          mimeType: "text/plain",
          kind: "file",
        },
        "txn",
      ),
    ).rejects.toMatchObject({ code: "media-failed" });

    const abortController = new AbortController();
    const cancelledClient = clientFor(room(false), {
      uploadContent: vi.fn(async () => {
        abortController.abort();
        throw new Error("request aborted with sensitive server detail");
      }),
      sendEvent: vi.fn(async () => ({ event_id: "$never" })),
    });
    await expect(
      sendMatrixAttachment(
        cancelledClient,
        {
          roomId: ROOM_ID,
          file: new Blob(["x"]),
          name: "x.txt",
          mimeType: "text/plain",
          kind: "file",
          abortController,
        },
        "txn",
      ),
    ).rejects.toMatchObject({
      code: "media-failed",
      message: "The attachment upload was cancelled.",
    });

    const fetcher = vi.fn();
    await expect(
      downloadMatrixAttachment(
        clientFor(room(), { mxcUrlToHttp: () => "https://example.test/media" }),
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "bad.bin",
            mimeType: "application/octet-stream",
            encryptedFile: {
              url: "mxc://example.test/bad",
              key: {
                alg: "wrong",
                key_ops: ["decrypt"],
                kty: "oct",
                k: "key",
                ext: true,
              },
              iv: "iv",
              hashes: { sha256: "hash" },
              v: "v2",
            },
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("enforces upload and download byte limits", async () => {
    const client = clientFor(room(false), {
      uploadContent: vi.fn(),
      sendEvent: vi.fn(),
      mxcUrlToHttp: () => "https://example.test/media",
    });
    const empty = new Blob([]);
    await expect(
      sendMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          file: empty,
          name: "empty.bin",
          mimeType: "application/octet-stream",
          kind: "file",
        },
        "txn",
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });

    const fetcher = vi.fn(async () =>
      new Response("small", {
        status: 200,
        headers: { "content-length": String(101 * 1024 * 1024) },
      }),
    );
    await expect(
      downloadMatrixAttachment(
        client,
        {
          roomId: ROOM_ID,
          attachment: {
            kind: "file",
            name: "large.bin",
            mimeType: "application/octet-stream",
            mxcUrl: "mxc://example.test/large",
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "media-invalid" });
  });
});

describe("Stage 2 Matrix onboarding operations", () => {
  it("trims searches, clamps limits, and discards invalid directory rows", async () => {
    const searchUserDirectory = vi.fn(async () => ({
      results: [
        {
          user_id: "@alex:example.test",
          display_name: "  Alex  ",
          avatar_url: "mxc://example.test/alex",
        },
        { user_id: "not-a-matrix-id", display_name: "Bad" },
        {
          user_id: "@sam:example.test",
          display_name: "   ",
          avatar_url: "https://tracker.invalid/avatar",
        },
      ],
    }));
    const client = clientFor(room(), { searchUserDirectory });

    await expect(searchMatrixUsers(client, " a ")).resolves.toEqual([]);
    await expect(searchMatrixUsers(client, "  alex  ", 500)).resolves.toEqual([
      {
        userId: "@alex:example.test",
        displayName: "Alex",
        avatarMxcUrl: "mxc://example.test/alex",
      },
      { userId: "@sam:example.test" },
    ]);
    expect(searchUserDirectory).toHaveBeenCalledTimes(1);
    expect(searchUserDirectory).toHaveBeenCalledWith({ term: "alex", limit: 50 });
  });

  it("creates private encrypted rooms with deduplicated invites", async () => {
    const createRoom = vi.fn(async () => ({ room_id: "!new:example.test" }));
    const client = clientFor(room(), { createRoom });

    await expect(
      createMatrixConversation(client, {
        name: "  Launch room  ",
        topic: "  Product launch  ",
        inviteUserIds: [
          " @alex:example.test ",
          "@alex:example.test",
          "@sam:example.test",
        ],
        direct: false,
        encrypted: true,
      }),
    ).resolves.toBe("!new:example.test");
    expect(createRoom).toHaveBeenCalledWith({
      preset: "private_chat",
      visibility: "private",
      is_direct: false,
      invite: ["@alex:example.test", "@sam:example.test"],
      name: "Launch room",
      topic: "Product launch",
      initial_state: [
        {
          type: "m.room.encryption",
          state_key: "",
          content: { algorithm: "m.megolm.v1.aes-sha2" },
        },
      ],
    });
  });

  it("requires exactly one invite for direct conversations", async () => {
    const createRoom = vi.fn(async () => ({ room_id: "!new:example.test" }));
    const client = clientFor(room(), { createRoom });
    await expect(
      createMatrixConversation(client, {
        inviteUserIds: [],
        direct: true,
        encrypted: true,
      }),
    ).rejects.toMatchObject({ code: "room-create-failed", recoverable: true });
    expect(createRoom).not.toHaveBeenCalled();
  });

  it("invites, accepts, declines, and updates server room mute rules", async () => {
    const invite = vi.fn(async () => ({}));
    const joinRoom = vi.fn(async () => room());
    const leave = vi.fn(async () => ({}));
    const setRoomMutePushRule = vi.fn(async () => undefined);
    const client = clientFor(room(), {
      invite,
      joinRoom,
      leave,
      setRoomMutePushRule,
    });

    await inviteMatrixUser(client, ROOM_ID, "  @alex:example.test  ");
    await updateMatrixInvitation(client, ROOM_ID, true);
    await updateMatrixInvitation(client, ROOM_ID, false);
    await setMatrixRoomMuted(client, ROOM_ID, true);

    expect(invite).toHaveBeenCalledWith(ROOM_ID, "@alex:example.test");
    expect(joinRoom).toHaveBeenCalledWith(ROOM_ID);
    expect(leave).toHaveBeenCalledWith(ROOM_ID);
    expect(setRoomMutePushRule).toHaveBeenCalledWith("global", ROOM_ID, true);
  });

  it("writes mentions-only and all-message Matrix room rules with sound", async () => {
    const setRoomMutePushRule = vi.fn(async () => undefined);
    const setPushRuleActions = vi.fn(async () => ({}));
    const setPushRuleEnabled = vi.fn(async () => ({}));
    const getPushRules = vi.fn(async () => ({}));
    const client = clientFor(room(), { setRoomMutePushRule, setPushRuleActions, setPushRuleEnabled, getPushRules,
      getRoomPushRule: () => ({ enabled: false, actions: ["dont_notify"] }) });
    await setMatrixRoomNotificationMode(client, ROOM_ID, "mentions");
    expect(setRoomMutePushRule).toHaveBeenCalledWith("global", ROOM_ID, true);
    await setMatrixRoomNotificationMode(client, ROOM_ID, "all");
    expect(setPushRuleActions).toHaveBeenCalledWith("global", "room", ROOM_ID, ["notify", { set_tweak: "sound", value: "default" }]);
    expect(setPushRuleEnabled).toHaveBeenCalledWith("global", "room", ROOM_ID, true);
    expect(getPushRules).toHaveBeenCalledTimes(2);
  });

  it("creates an all-message rule and removes it when restoring room defaults", async () => {
    const addPushRule = vi.fn(async () => ({}));
    const deletePushRule = vi.fn(async () => ({}));
    let hasRule = false;
    const client = clientFor(room(), { addPushRule, deletePushRule,
      getRoomPushRule: () => hasRule ? { enabled: true, actions: ["notify"] } : undefined });
    await setMatrixRoomNotificationMode(client, ROOM_ID, "all");
    expect(addPushRule).toHaveBeenCalledWith("global", "room", ROOM_ID, { actions: ["notify", { set_tweak: "sound", value: "default" }] });
    hasRule = true;
    await setMatrixRoomNotificationMode(client, ROOM_ID, "default");
    expect(deletePushRule).toHaveBeenCalledWith("global", "room", ROOM_ID);
  });

  it("joins a public room that is not already in the local room list", async () => {
    const joinRoom = vi.fn(async () => room());
    const client = clientFor(room(), {
      getRoom: () => null,
      joinRoom,
    });

    await updateMatrixInvitation(client, "!public:example.test", true);

    expect(joinRoom).toHaveBeenCalledWith("!public:example.test");
  });

  it("resolves @username and full Matrix IDs into m.mentions and formatted HTML", async () => {
    const loadMembersIfNeeded = vi.fn(async () => true);
    const sendEvent = vi.fn(async () => ({ event_id: "$mention-msg" }));
    const bob = {
      userId: "@bob:example.test",
      name: "Bob Stone",
      membership: "join" as const,
    };
    const carol = {
      userId: "@carol:other.test",
      name: "Carol",
      membership: "join" as const,
    };
    const testRoom: MatrixSdkRoom = {
      ...room(false),
      membersLoaded: () => false,
      loadMembersIfNeeded,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        bob,
        carol,
      ],
      getMember: (userId) =>
        userId === bob.userId ? bob : userId === carol.userId ? carol : null,
    };
    const client = clientFor(testRoom, { sendEvent });

    await sendMatrixMessage(
      client,
      { roomId: ROOM_ID, body: "Hey @bob and @carol:other.test (not email@bob.example)" },
      "txn-mentions",
    );

    expect(loadMembersIfNeeded).toHaveBeenCalledTimes(1);
    expect(sendEvent).toHaveBeenCalledWith(
      ROOM_ID,
      "m.room.message",
      expect.objectContaining({
        msgtype: "m.text",
        body: "Hey @bob and @carol:other.test (not email@bob.example)",
        "m.mentions": { user_ids: ["@bob:example.test", "@carol:other.test"] },
        format: "org.matrix.custom.html",
        formatted_body:
          'Hey <a href="https://matrix.to/#/%40bob%3Aexample.test">@Bob Stone</a> and <a href="https://matrix.to/#/%40carol%3Aother.test">@Carol</a> (not email@bob.example)',
      }),
      "txn-mentions",
    );
  });

  it("treats incoming m.mentions targeting the current user as highlighted and notifiable", () => {
    const mentionEvent: MatrixSdkEvent = {
      ...event("$incoming-mention"),
      getSender: () => "@bob:example.test",
      getContent: () => ({
        msgtype: "m.text",
        body: "Hey @alice check this",
        "m.mentions": { user_ids: ["@alice:example.test"] },
      }),
    };
    const client = clientFor(room(false), {
      getPushActionsForEvent: () => ({ notify: false, tweaks: {} }),
    });

    const normalized = normalizeClientEvent(
      client,
      mentionEvent,
      room(false),
      "https://matrix.example.test",
    );

    expect(normalized).toMatchObject({
      eventId: "$incoming-mention",
      isHighlight: true,
      isNotifiable: true,
    });
  });

  it("respects disabled mention push rules for incoming m.mentions", () => {
    const mentionEvent: MatrixSdkEvent = {
      ...event("$suppressed-mention"),
      getSender: () => "@bob:example.test",
      getContent: () => ({
        msgtype: "m.text",
        body: "Hey @alice",
        "m.mentions": { user_ids: ["@alice:example.test"] },
      }),
    };
    const client = clientFor(room(false), {
      pushRules: {
        global: {
          override: [{ rule_id: ".m.rule.is_user_mention", enabled: false }],
        },
      },
      getPushActionsForEvent: () => ({ notify: false, tweaks: {} }),
    });

    const normalized = normalizeClientEvent(
      client,
      mentionEvent,
      room(false),
      "https://matrix.example.test",
    );

    expect(normalized).toMatchObject({
      eventId: "$suppressed-mention",
      isHighlight: false,
      isNotifiable: false,
    });
  });
});
