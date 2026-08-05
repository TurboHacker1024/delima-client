import { describe, expect, it } from "vitest";
import type { TimelineMessage } from "../../src/domain/models";
import {
  canEditMessage,
  canReactToMessage,
  canRedactMessage,
  canReplyToMessage,
  cancelLocalRelation,
  createOptimisticRelation,
  createQuotedContextView,
  createReactionAccessibleLabel,
  decideReactionToggle,
  markRelationFailed,
  prepareRelationRetry,
  projectMessageRelations,
  reconcileRelations,
  type EditRelation,
  type MessageRelation,
  type ReactionRelation,
  type RedactionRelation,
  type ReplyRelation,
} from "../../src/domain/relations";

const ROOM_ID = "!room:example.org";
const ME = "@me:example.org";
const ALICE = "@alice:example.org";

function message(
  eventId: string,
  timestamp: number,
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    senderId: ALICE,
    senderName: "Alice",
    timestamp,
    kind: "text",
    body: "Original body",
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

function edit(
  eventId: string,
  targetEventId: string,
  timestamp: number,
  overrides: Partial<EditRelation> = {},
): EditRelation {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    targetEventId,
    senderId: ALICE,
    timestamp,
    deliveryState: "sent",
    sendAttempt: 1,
    kind: "edit",
    body: `Edit at ${timestamp}`,
    ...overrides,
  };
}

function reaction(
  eventId: string,
  targetEventId: string,
  senderId: string,
  key: string,
  timestamp: number,
  overrides: Partial<ReactionRelation> = {},
): ReactionRelation {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    targetEventId,
    senderId,
    timestamp,
    deliveryState: "sent",
    sendAttempt: 1,
    kind: "reaction",
    key,
    ...overrides,
  };
}

function redaction(
  eventId: string,
  targetEventId: string,
  timestamp: number,
  overrides: Partial<RedactionRelation> = {},
): RedactionRelation {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    targetEventId,
    senderId: ALICE,
    timestamp,
    deliveryState: "sent",
    sendAttempt: 1,
    kind: "redaction",
    ...overrides,
  };
}

function reply(
  eventId: string,
  targetEventId: string,
  timestamp: number,
  overrides: Partial<ReplyRelation> = {},
): ReplyRelation {
  return {
    id: eventId,
    eventId,
    roomId: ROOM_ID,
    targetEventId,
    senderId: ME,
    timestamp,
    deliveryState: "sent",
    sendAttempt: 1,
    kind: "reply",
    ...overrides,
  };
}

describe("optimistic relation lifecycle", () => {
  it("creates typed local relations and validates unsafe empty inputs", () => {
    expect(
      createOptimisticRelation({
        kind: "edit",
        roomId: ROOM_ID,
        targetEventId: "$original",
        senderId: ME,
        transactionId: "txn-edit",
        timestamp: 10,
        body: "Updated body",
      }),
    ).toMatchObject({
      id: "local:txn-edit",
      kind: "edit",
      body: "Updated body",
      deliveryState: "sending",
      sendAttempt: 1,
    });
    expect(() =>
      createOptimisticRelation({
        kind: "reaction",
        roomId: ROOM_ID,
        targetEventId: "$original",
        senderId: ME,
        transactionId: "txn-reaction",
        timestamp: 10,
        key: "   ",
      }),
    ).toThrow("A reaction key cannot be empty.");
    expect(() =>
      createOptimisticRelation({
        kind: "reply",
        roomId: ROOM_ID,
        targetEventId: " $original",
        senderId: ME,
        transactionId: "txn-reply",
        timestamp: 10,
      }),
    ).toThrow("A target event identifier");
  });

  it("keeps retries idempotent and reconciles a canonical server echo", () => {
    const local = createOptimisticRelation({
      kind: "reaction",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ME,
      transactionId: "txn-1",
      timestamp: 10,
      key: "👍",
    });
    const retry = prepareRelationRetry(markRelationFailed(local));
    expect(retry).toMatchObject({
      id: local.id,
      transactionId: "txn-1",
      deliveryState: "sending",
      sendAttempt: 2,
    });

    const canonical = reaction("$reaction", "$original", ME, "👍", 11, {
      transactionId: "txn-1",
    });
    const [reconciled] = reconcileRelations([retry], [canonical]);
    expect(reconciled).toMatchObject({
      id: "local:txn-1",
      eventId: "$reaction",
      transactionId: "txn-1",
      deliveryState: "sent",
      sendAttempt: 2,
    });
  });

  it("does not let a stale local failure overrule a canonical event", () => {
    const local = createOptimisticRelation({
      kind: "edit",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ALICE,
      transactionId: "txn-edit",
      timestamp: 5,
      body: "Local",
    });
    const canonical = edit("$edit", "$original", 6, {
      transactionId: "txn-edit",
      body: "Canonical",
    });
    const staleFailure = markRelationFailed(local);
    const reconciled = reconcileRelations([canonical], [staleFailure]);
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]).toMatchObject({
      eventId: "$edit",
      body: "Canonical",
      deliveryState: "sent",
    });
  });

  it("uses a new stable identity only when a retry gets a replacement transaction", () => {
    const local = createOptimisticRelation({
      kind: "redaction",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ME,
      transactionId: "txn-delete",
      timestamp: 10,
      reason: "  No longer relevant  ",
    });
    const retry = prepareRelationRetry(markRelationFailed(local), "txn-new");
    expect(retry).toMatchObject({
      id: "local:txn-new",
      transactionId: "txn-new",
      reason: "No longer relevant",
      sendAttempt: 2,
    });
  });
});

describe("edit and redaction projection", () => {
  it("applies only the latest same-sender edit without mutating the source", () => {
    const original = message("$original", 1, {
      formattedBody: "<strong>Original</strong>",
    });
    const forged = edit("$forged", "$original", 4, {
      senderId: ME,
      body: "Forged",
    });
    const relations = [
      edit("$edit-1", "$original", 2, { body: "First" }),
      edit("$edit-2", "$original", 3, {
        body: "Latest",
        formattedBody: "<em>Latest</em>",
      }),
      forged,
    ];
    const [view] = projectMessageRelations([original], relations);

    expect(view?.message).toMatchObject({
      body: "Latest",
      formattedBody: "<em>Latest</em>",
      isEdited: true,
    });
    expect(view?.appliedEdit?.eventId).toBe("$edit-2");
    expect(original).toMatchObject({
      body: "Original body",
      formattedBody: "<strong>Original</strong>",
      isEdited: false,
    });
  });

  it("falls back to the previous edit when the latest replacement is redacted", () => {
    const relations: MessageRelation[] = [
      edit("$edit-1", "$original", 2, { body: "First" }),
      edit("$edit-2", "$original", 3, { body: "Second" }),
      redaction("$remove-edit", "$edit-2", 4),
    ];
    const [view] = projectMessageRelations(
      [message("$original", 1)],
      relations,
    );
    expect(view?.message.body).toBe("First");
    expect(view?.appliedEdit?.eventId).toBe("$edit-1");
  });

  it("applies an optimistic edit immediately and rolls it back on failure", () => {
    const original = message("$original", 1, { senderId: ME, senderName: "Me" });
    const local = createOptimisticRelation({
      kind: "edit",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ME,
      transactionId: "txn-edit",
      timestamp: 2,
      body: "Optimistic",
    });
    expect(projectMessageRelations([original], [local])[0]?.message.body).toBe(
      "Optimistic",
    );

    const [failedView] = projectMessageRelations(
      [original],
      [markRelationFailed(local)],
    );
    expect(failedView?.message.body).toBe("Original body");
    expect(failedView?.failedRelations).toHaveLength(1);
  });

  it("strips all display content for deletion and restores it after failure", () => {
    const original = message("$original", 1, {
      body: "Private",
      formattedBody: "<strong>Private</strong>",
    });
    const local = createOptimisticRelation({
      kind: "redaction",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ALICE,
      transactionId: "txn-delete",
      timestamp: 2,
    });
    const [deleting] = projectMessageRelations([original], [local]);
    expect(deleting?.message).toMatchObject({
      kind: "redacted",
      body: undefined,
      formattedBody: undefined,
      isEdited: false,
    });
    expect(deleting?.appliedRedaction?.deliveryState).toBe("sending");

    const [failed] = projectMessageRelations(
      [original],
      [markRelationFailed(local)],
    );
    expect(failed?.message).toMatchObject({ kind: "text", body: "Private" });
    expect(failed?.failedRelations).toHaveLength(1);
  });
});

describe("reaction aggregation and toggling", () => {
  it("deduplicates each sender, groups deterministically, and labels accessibly", () => {
    const target = message("$original", 1);
    const relations = [
      reaction("$alice-old", "$original", ALICE, "👍", 2),
      reaction("$alice-new", "$original", ALICE, "👍", 3),
      reaction("$mine", "$original", ME, "👍", 4),
      reaction("$heart", "$original", ALICE, "❤️", 5),
    ];
    const [view] = projectMessageRelations([target], relations, {
      currentUserId: ME,
    });
    const thumbs = view?.reactions.find(({ key }) => key === "👍");
    expect(thumbs).toMatchObject({
      count: 2,
      senderIds: [ALICE, ME],
      hasCurrentUser: true,
      isPending: false,
    });
    expect(
      createReactionAccessibleLabel(thumbs!, (senderId) =>
        senderId === ME ? "You" : "Alice",
      ),
    ).toBe("👍, 2 reactions from Alice and You.");
    expect(decideReactionToggle(view!, "👍", ME)).toEqual({
      action: "remove",
      reactionEventId: "$mine",
    });
  });

  it("rolls back failed reactions and cancels a pending toggle locally", () => {
    const target = message("$original", 1);
    const local = createOptimisticRelation({
      kind: "reaction",
      roomId: ROOM_ID,
      targetEventId: "$original",
      senderId: ME,
      transactionId: "txn-reaction",
      timestamp: 2,
      key: "👍",
    });
    const [pending] = projectMessageRelations([target], [local], {
      currentUserId: ME,
    });
    expect(pending?.reactions[0]).toMatchObject({
      count: 1,
      hasCurrentUser: true,
      isPending: true,
    });
    expect(decideReactionToggle(pending!, "👍", ME)).toEqual({
      action: "cancel-local",
      relationId: local.id,
    });
    expect(cancelLocalRelation([local], local.id)).toEqual([]);

    const [failed] = projectMessageRelations(
      [target],
      [markRelationFailed(local)],
      { currentUserId: ME },
    );
    expect(failed?.reactions).toEqual([]);
    expect(failed?.failedRelations).toHaveLength(1);
  });

  it("removes a reaction when its canonical event is redacted", () => {
    const relations: MessageRelation[] = [
      reaction("$reaction", "$original", ALICE, "👍", 2),
      redaction("$remove-reaction", "$reaction", 3),
    ];
    const [view] = projectMessageRelations(
      [message("$original", 1)],
      relations,
    );
    expect(view?.reactions).toEqual([]);
  });

  it("restores a reaction when its optimistic removal fails", () => {
    const canonical = reaction("$reaction", "$original", ME, "👍", 2);
    const removal = createOptimisticRelation({
      kind: "redaction",
      roomId: ROOM_ID,
      targetEventId: "$reaction",
      senderId: ME,
      transactionId: "txn-remove-reaction",
      timestamp: 3,
    });
    expect(
      projectMessageRelations(
        [message("$original", 1)],
        [canonical, removal],
      )[0]?.reactions,
    ).toEqual([]);

    const [restored] = projectMessageRelations(
      [message("$original", 1)],
      [canonical, markRelationFailed(removal)],
      { currentUserId: ME },
    );
    expect(restored?.reactions[0]).toMatchObject({
      key: "👍",
      count: 1,
      hasCurrentUser: true,
    });
    expect(restored?.failedRelations).toHaveLength(1);
  });

  it("does not let a relation redaction cross room boundaries", () => {
    const canonical = reaction("$reaction", "$original", ALICE, "👍", 2);
    const crossRoomRemoval = redaction(
      "$cross-room-remove",
      "$reaction",
      3,
      { roomId: "!other:example.org" },
    );
    const [view] = projectMessageRelations(
      [message("$original", 1)],
      [canonical, crossRoomRemoval],
    );
    expect(view?.reactions).toHaveLength(1);
  });

  it("does not remove canonical relations through the local-cancel helper", () => {
    const canonical = reaction("$reaction", "$original", ME, "👍", 2);
    expect(cancelLocalRelation([canonical], canonical.id)).toEqual([canonical]);
  });
});

describe("reply context", () => {
  it("uses the target's effective edited body and a jump-safe label", () => {
    const parent = message("$parent", 1, {
      body: "Original\n  parent body",
    });
    const child = message("$reply", 3, {
      senderId: ME,
      senderName: "Me",
      body: "My reply",
    });
    const [parentView, replyView] = projectMessageRelations(
      [parent, child],
      [
        edit("$parent-edit", "$parent", 2, { body: "Edited parent body" }),
        reply("$reply", "$parent", 3),
      ],
    );
    expect(parentView?.message.body).toBe("Edited parent body");
    expect(replyView?.reply).toEqual({
      targetEventId: "$parent",
      state: "available",
      senderId: "@alice:example.org",
      senderName: "Alice",
      preview: "Edited parent body",
      accessibleLabel: "Reply to Alice: Edited parent body",
      canJumpToEvent: true,
    });
  });

  it("handles removed, unloaded, empty-preview, and cross-room targets safely", () => {
    const reference = reply("$reply", "$parent", 2);
    const parent = message("$parent", 1);
    expect(
      createQuotedContextView(reference, {
        ...parent,
        kind: "redacted",
        body: undefined,
      }),
    ).toMatchObject({
      state: "removed",
      preview: "Message removed",
      accessibleLabel: "Reply to a removed message from Alice.",
      canJumpToEvent: true,
    });
    expect(createQuotedContextView(reference, undefined)).toMatchObject({
      state: "unavailable",
      canJumpToEvent: false,
    });
    expect(
      createQuotedContextView(reference, { ...parent, body: undefined }),
    ).toMatchObject({
      state: "unavailable",
      senderName: "Alice",
      canJumpToEvent: true,
    });
    expect(
      createQuotedContextView(reference, {
        ...parent,
        roomId: "!other:example.org",
        body: "Must not leak",
      }),
    ).toEqual({
      targetEventId: "$parent",
      state: "unavailable",
      preview: "Original message unavailable",
      accessibleLabel: "Reply to an unavailable message.",
      canJumpToEvent: false,
    });
  });

  it("normalizes whitespace and truncates without splitting Unicode code points", () => {
    const reference = reply("$reply", "$parent", 2);
    const quote = createQuotedContextView(
      reference,
      message("$parent", 1, { body: "🙂🙂  hello\nworld" }),
      { maxPreviewLength: 8 },
    );
    expect(quote.preview).toBe("🙂🙂 hell…");
    expect(Array.from(quote.preview)).toHaveLength(8);
  });

  it("associates an optimistic reply by transaction identity", () => {
    const parent = message("$parent", 1);
    const child = message("", 2, {
      id: "local:txn-reply",
      eventId: undefined,
      transactionId: "txn-reply",
      senderId: ME,
      senderName: "Me",
      body: "Pending reply",
      deliveryState: "sending",
    });
    const localReply = createOptimisticRelation({
      kind: "reply",
      roomId: ROOM_ID,
      targetEventId: "$parent",
      senderId: ME,
      transactionId: "txn-reply",
      timestamp: 2,
    });
    const [, replyView] = projectMessageRelations([parent, child], [localReply]);
    expect(replyView?.reply).toMatchObject({
      state: "available",
      preview: "Original body",
    });
  });

  it("does not retain quote metadata on a redacted reply row", () => {
    const parent = message("$parent", 1);
    const child = message("$reply", 2, {
      senderId: ME,
      senderName: "Me",
      body: "Reply",
    });
    const [, replyView] = projectMessageRelations(
      [parent, child],
      [reply("$reply", "$parent", 2), redaction("$remove-reply", "$reply", 3)],
    );
    expect(replyView?.message.kind).toBe("redacted");
    expect(replyView?.reply).toBeUndefined();
  });
});

describe("action availability", () => {
  it("requires canonical events, ownership for edits, and moderation to redact others", () => {
    const theirs = message("$original", 1);
    expect(canReplyToMessage(theirs)).toBe(true);
    expect(canReactToMessage(theirs)).toBe(true);
    expect(canEditMessage(theirs, ME)).toBe(false);
    expect(canEditMessage(theirs, ALICE)).toBe(true);
    expect(canRedactMessage(theirs, ME)).toBe(false);
    expect(canRedactMessage(theirs, ME, true)).toBe(true);

    const pending = { ...theirs, eventId: undefined, deliveryState: "sending" as const };
    expect(canReplyToMessage(pending)).toBe(false);
    expect(canReactToMessage({ ...theirs, kind: "redacted" })).toBe(false);
  });
});
