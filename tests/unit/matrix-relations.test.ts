import { describe, expect, it } from "vitest";
import type { TimelineMessage } from "@/src/domain/models";
import {
  projectMessageRelations,
  type MessageRelation,
} from "@/src/domain/relations";
import {
  isInvisibleRelationEvent,
  normalizeMatrixRelation,
  projectMatrixRelations,
} from "@/src/matrix/relations";
import type { MatrixSdkEvent } from "@/src/matrix/sdk-types";

const ROOM_ID = "!room:example.test";

function event(
  type: string,
  content: Record<string, unknown>,
  overrides: Partial<MatrixSdkEvent> = {},
): MatrixSdkEvent {
  return {
    status: null,
    getId: () => "$relation",
    getTxnId: () => undefined,
    getSender: () => "@alice:example.test",
    getRoomId: () => ROOM_ID,
    getTs: () => 200,
    getType: () => type,
    getWireType: () => type,
    getContent: () => content,
    getOriginalContent: () => content,
    getUnsigned: () => ({}),
    isEncrypted: () => false,
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getClearContent: () => null,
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
    senderName: "Alice",
    timestamp: 100,
    kind: "text",
    body,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

describe("Matrix relation normalization", () => {
  it("normalizes edits from m.new_content and preserves canonical identity", () => {
    const edit = event(
      "m.room.message",
      {
        msgtype: "m.text",
        body: "* replacement",
        "m.new_content": {
          msgtype: "m.text",
          body: "replacement",
          formatted_body: "<strong>replacement</strong>",
        },
        "m.relates_to": { rel_type: "m.replace", event_id: "$target" },
      },
      {
        getId: () => "$edit",
        getTxnId: () => "txn-edit",
        getTs: () => 300,
      },
    );

    expect(normalizeMatrixRelation(edit, ROOM_ID)).toEqual({
      id: "$edit",
      eventId: "$edit",
      transactionId: "txn-edit",
      roomId: ROOM_ID,
      targetEventId: "$target",
      senderId: "@alice:example.test",
      timestamp: 300,
      deliveryState: "sent",
      sendAttempt: 1,
      kind: "edit",
      body: "replacement",
      formattedBody: "<strong>replacement</strong>",
    });
    expect(isInvisibleRelationEvent(edit)).toBe(true);
  });

  it("normalizes replies, annotations, and redactions", () => {
    const reply = event("m.room.message", {
      msgtype: "m.text",
      body: "reply",
      "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
    });
    const reaction = event(
      "m.reaction",
      {
        "m.relates_to": {
          rel_type: "m.annotation",
          event_id: "$target",
          key: " 👍 ",
        },
      },
      { getId: () => "$reaction", status: "sending" },
    );
    const redaction = event(
      "m.room.redaction",
      { reason: "  duplicate  " },
      {
        getId: () => "$redaction",
        getAssociatedId: () => "$reaction",
      },
    );

    expect(normalizeMatrixRelation(reply, ROOM_ID)).toMatchObject({
      kind: "reply",
      targetEventId: "$target",
    });
    expect(normalizeMatrixRelation(reaction, ROOM_ID)).toMatchObject({
      kind: "reaction",
      eventId: "$reaction",
      targetEventId: "$target",
      key: "👍",
      deliveryState: "sending",
    });
    expect(normalizeMatrixRelation(redaction, ROOM_ID)).toMatchObject({
      kind: "redaction",
      targetEventId: "$reaction",
      reason: "duplicate",
    });
    expect(isInvisibleRelationEvent(reply)).toBe(false);
    expect(isInvisibleRelationEvent(reaction)).toBe(true);
    expect(isInvisibleRelationEvent(redaction)).toBe(true);
  });

  it("uses transaction identity for local echoes and rejects malformed relations", () => {
    const local = event(
      "m.reaction",
      {
        "m.relates_to": {
          rel_type: "m.annotation",
          event_id: "$target",
          key: "🔥",
        },
      },
      {
        getId: () => undefined,
        getTxnId: () => undefined,
        getUnsigned: () => ({ transaction_id: "txn-local" }),
        status: "not_sent",
      },
    );
    expect(normalizeMatrixRelation(local, ROOM_ID)).toMatchObject({
      id: "local:txn-local",
      transactionId: "txn-local",
      deliveryState: "failed",
    });

    expect(
      normalizeMatrixRelation(
        event("m.reaction", {
          "m.relates_to": {
            rel_type: "m.reference",
            event_id: "$target",
            key: "👍",
          },
        }),
        ROOM_ID,
      ),
    ).toBeNull();
    expect(
      normalizeMatrixRelation(
        event("m.room.message", {
          "m.new_content": { body: "   " },
          "m.relates_to": { rel_type: "m.replace", event_id: "$target" },
        }),
        ROOM_ID,
      ),
    ).toBeNull();
  });
});

describe("Matrix relation projection", () => {
  it("applies edits and reply context while aggregating canonical reactions", () => {
    const target = message("$target", "Original");
    const replyMessage = message("$reply", "Answer", {
      senderId: "@bob:example.test",
      senderName: "Bob",
      timestamp: 400,
    });
    const events = [
      event(
        "m.room.message",
        {
          "m.new_content": { msgtype: "m.text", body: "Edited" },
          "m.relates_to": { rel_type: "m.replace", event_id: "$target" },
        },
        { getId: () => "$edit", getTs: () => 300 },
      ),
      event(
        "m.room.message",
        {
          body: "Answer",
          "m.relates_to": { "m.in_reply_to": { event_id: "$target" } },
        },
        {
          getId: () => "$reply",
          getSender: () => "@bob:example.test",
          getTs: () => 400,
        },
      ),
      event(
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$target",
            key: "👍",
          },
        },
        { getId: () => "$mine", getTs: () => 500 },
      ),
      event(
        "m.reaction",
        {
          "m.relates_to": {
            rel_type: "m.annotation",
            event_id: "$target",
            key: "👍",
          },
        },
        {
          getId: () => "$bob",
          getSender: () => "@bob:example.test",
          getTs: () => 600,
        },
      ),
    ];

    const projected = projectMatrixRelations(
      [target, replyMessage],
      events,
      ROOM_ID,
      "@alice:example.test",
    );

    expect(projected[0]).toMatchObject({
      eventId: "$target",
      body: "Edited",
      isEdited: true,
      reactions: [
        {
          key: "👍",
          count: 2,
          hasCurrentUser: true,
          currentUserEventId: "$mine",
          senderIds: ["@alice:example.test", "@bob:example.test"],
        },
      ],
    });
    expect(projected[1]).toMatchObject({
      eventId: "$reply",
      reply: {
        targetEventId: "$target",
        state: "available",
        senderName: "Alice",
        preview: "Edited",
        canJumpToEvent: true,
      },
    });
  });

  it("removes a redacted reaction and redacts a visible message", () => {
    const target = message("$target", "Original");
    const reaction = event(
      "m.reaction",
      {
        "m.relates_to": {
          rel_type: "m.annotation",
          event_id: "$target",
          key: "🔥",
        },
      },
      { getId: () => "$reaction", getTs: () => 200 },
    );
    const redactReaction = event(
      "m.room.redaction",
      {},
      {
        getId: () => "$undo",
        getAssociatedId: () => "$reaction",
        getTs: () => 300,
      },
    );
    const redactTarget = event(
      "m.room.redaction",
      {},
      {
        getId: () => "$remove",
        getAssociatedId: () => "$target",
        getTs: () => 400,
      },
    );

    const afterUndo = projectMatrixRelations(
      [target],
      [reaction, redactReaction],
      ROOM_ID,
      "@alice:example.test",
    );
    expect(afterUndo[0]?.reactions).toEqual([]);

    const afterRemoval = projectMatrixRelations(
      [target],
      [reaction, redactTarget],
      ROOM_ID,
      "@alice:example.test",
    );
    expect(afterRemoval[0]).toMatchObject({
      kind: "redacted",
      isEdited: false,
      reactions: [],
    });
    expect(afterRemoval[0]?.body).toBeUndefined();
  });

  it("indexes a relation-heavy projection instead of scanning every relation per row", () => {
    let eventIdReads = 0;
    const messageCount = 400;
    const messages = Array.from({ length: messageCount }, (_, index) => {
      const value = message(`$message-${index}`, `Message ${index}`);
      Object.defineProperty(value, "eventId", {
        configurable: true,
        enumerable: true,
        get: () => {
          eventIdReads += 1;
          return `$message-${index}`;
        },
      });
      return value;
    });
    const relations: MessageRelation[] = Array.from(
      { length: messageCount * 3 },
      (_, index) => ({
        id: `$reaction-${index}`,
        eventId: `$reaction-${index}`,
        roomId: ROOM_ID,
        targetEventId: `$message-${index % messageCount}`,
        senderId: `@sender-${index % 7}:example.test`,
        timestamp: 1_000 + index,
        deliveryState: "sent",
        sendAttempt: 1,
        kind: "reaction",
        key: Math.floor(index / messageCount) % 2 === 0 ? "👍" : "🚀",
      }),
    );

    const projected = projectMessageRelations(messages, relations, {
      currentUserId: "@sender-0:example.test",
    });

    expect(projected).toHaveLength(messageCount);
    expect(projected[0]?.reactions).toHaveLength(2);
    // A nested message x relation scan would exceed 480,000 reads here. The
    // index should inspect each row only a small, deterministic number of times.
    expect(eventIdReads).toBeLessThanOrEqual(messageCount * 5);
  });
});
