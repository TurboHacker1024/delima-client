import { describe, expect, it } from "vitest";
import {
  filterBlockedConversation,
  filterBlockedTimeline,
  isBlockedDirectConversation,
  normalizeBlockedUserIds,
  parseBlockedUserIds,
  roomContainsBlockedParticipant,
  serializeBlockedUserIds,
} from "@/src/domain/blocked-users";
import type { Conversation, TimelineMessage } from "@/src/domain/models";

const BLOCKED = "@blocked:example.test";
const ALLOWED = "@allowed:example.test";
const CURRENT = "@me:example.test";

function message(
  eventId: string,
  senderId: string,
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId: "!shared:example.test",
    senderId,
    senderName: senderId === BLOCKED ? "Blocked Person" : "Allowed Person",
    timestamp: 100,
    kind: "text",
    body: `body:${eventId}`,
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

function conversation(
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id: "!shared:example.test",
    name: "Shared room",
    participantCount: 3,
    membersComplete: true,
    participantNames: ["Allowed Person", "Blocked Person"],
    participantPresence: [
      {
        userId: ALLOWED,
        name: "Allowed Person",
        state: "available",
      },
      {
        userId: BLOCKED,
        name: "Blocked Person",
        state: "available",
        statusMessage: "Private status",
      },
    ],
    typingParticipants: [
      { userId: BLOCKED, name: "Blocked Person", state: "available" },
    ],
    blockedParticipantIds: [BLOCKED, "@stale:example.test"],
    membership: "joined",
    isEncrypted: true,
    encryptionState: "encrypted",
    isMuted: false,
    lastActivityAt: 300,
    lastMessagePreview: "Blocked private text",
    lastMessageSenderId: BLOCKED,
    unreadCount: 7,
    mentionCount: 2,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

describe("blocked-user domain policy", () => {
  it("normalizes, sorts, parses, and rejects malformed Matrix user IDs", () => {
    const blocked = normalizeBlockedUserIds([
      ` ${BLOCKED} `,
      ALLOWED,
      BLOCKED,
      "blocked:example.test",
      "@missing-server",
      "@space name:example.test",
      "",
    ]);

    expect([...blocked]).toEqual([BLOCKED, ALLOWED]);
    expect(serializeBlockedUserIds(blocked)).toBe(
      JSON.stringify([ALLOWED, BLOCKED]),
    );
    expect([...parseBlockedUserIds(serializeBlockedUserIds(blocked))]).toEqual([
      ALLOWED,
      BLOCKED,
    ]);
    expect(parseBlockedUserIds("not-json").size).toBe(0);
    expect(parseBlockedUserIds(JSON.stringify({ [BLOCKED]: {} })).size).toBe(0);
  });

  it("scrubs blocked historical messages and their nested privacy metadata", () => {
    const visible = message("$visible", ALLOWED, {
      reactions: [
        {
          key: "👍",
          count: 3,
          senderIds: [BLOCKED, ALLOWED, CURRENT],
          hasCurrentUser: true,
          isPending: false,
          currentUserEventId: "$mine",
        },
        {
          key: "👀",
          count: 1,
          senderIds: [BLOCKED],
          hasCurrentUser: false,
          isPending: false,
        },
      ],
      readBy: [
        { userId: BLOCKED, name: "Blocked Person", readAt: 300 },
        { userId: ALLOWED, name: "Allowed Person", readAt: 250 },
      ],
      reply: {
        targetEventId: "$blocked-parent",
        senderId: BLOCKED,
        senderName: "Blocked Person",
        state: "available",
        preview: "Sensitive quoted text",
        canJumpToEvent: true,
      },
    });
    const legacyReply = message("$legacy-reply", ALLOWED, {
      reply: {
        targetEventId: "$legacy-parent",
        senderName: "Unknown legacy sender",
        state: "available",
        preview: "Legacy cached quote",
        canJumpToEvent: true,
      },
    });

    const filtered = filterBlockedTimeline(
      [
        message("$old-blocked", BLOCKED, { timestamp: 1 }),
        visible,
        legacyReply,
      ],
      new Set([BLOCKED]),
    );

    expect(filtered.map(({ eventId }) => eventId)).toEqual([
      "$visible",
      "$legacy-reply",
    ]);
    expect(filtered[0]).toMatchObject({
      reactions: [
        {
          key: "👍",
          count: 2,
          senderIds: [ALLOWED, CURRENT],
          hasCurrentUser: true,
          currentUserEventId: "$mine",
        },
      ],
      readBy: [{ userId: ALLOWED, name: "Allowed Person", readAt: 250 }],
      reply: {
        targetEventId: "$blocked-parent",
        state: "unavailable",
        preview: "Original message unavailable",
        canJumpToEvent: false,
      },
    });
    expect(filtered[0]?.reply).not.toHaveProperty("senderName");
    expect(filtered[0]?.reply).not.toHaveProperty("senderId");
    // Cached replies written before sender IDs were retained must fail closed.
    expect(filtered[1]?.reply).toEqual({
      targetEventId: "$legacy-parent",
      state: "unavailable",
      preview: "Original message unavailable",
      canJumpToEvent: false,
    });
  });

  it("returns independent timeline arrays without rewriting clean messages", () => {
    const original = message("$visible", ALLOWED);
    const input = [original];
    const filtered = filterBlockedTimeline(input, new Set());

    expect(filtered).toEqual([original]);
    expect(filtered).not.toBe(input);
    expect(filtered[0]).toBe(original);
  });

  it("scrubs stale summaries while preserving awareness of joined blocked members", () => {
    const filtered = filterBlockedConversation(
      conversation(),
      new Set([BLOCKED]),
    );

    expect(filtered).toMatchObject({
      participantCount: 3,
      participantNames: ["Allowed Person", "Blocked Person"],
      participantPresence: [
        { userId: ALLOWED, name: "Allowed Person", state: "available" },
      ],
      blockedParticipantIds: [BLOCKED],
      unreadCount: 0,
      mentionCount: 0,
    });
    expect(filtered.typingParticipants).toBeUndefined();
    expect(filtered.lastActivityAt).toBeUndefined();
    expect(filtered.lastMessagePreview).toBeUndefined();
    expect(filtered.lastMessageSenderId).toBeUndefined();
  });

  it("removes a blocked direct-chat avatar and classifies privacy-sensitive rooms", () => {
    const direct = conversation({
      participantCount: 2,
      avatarUrl: "https://example.test/blocked.png",
    });
    const filtered = filterBlockedConversation(direct, new Set([BLOCKED]));

    expect(filtered.avatarUrl).toBeUndefined();
    expect(roomContainsBlockedParticipant(filtered)).toBe(true);
    expect(isBlockedDirectConversation(filtered)).toBe(true);
    expect(
      isBlockedDirectConversation({ ...filtered, membership: "left" }),
    ).toBe(false);
    expect(
      isBlockedDirectConversation({ ...filtered, participantCount: 3 }),
    ).toBe(false);
  });

  it("clears stale blocked-participant markers after the authoritative list is emptied", () => {
    const blockedSnapshot = filterBlockedConversation(
      conversation({
        participantCount: 2,
        avatarUrl: "https://example.test/blocked.png",
      }),
      new Set([BLOCKED]),
    );

    expect(blockedSnapshot.blockedParticipantIds).toEqual([BLOCKED]);
    expect(blockedSnapshot.avatarUrl).toBeUndefined();

    const unblockedSnapshot = filterBlockedConversation(
      blockedSnapshot,
      new Set(),
    );

    expect(unblockedSnapshot.blockedParticipantIds).toBeUndefined();
    expect(roomContainsBlockedParticipant(unblockedSnapshot)).toBe(false);
    expect(isBlockedDirectConversation(unblockedSnapshot)).toBe(false);
    // Scrubbed profile and message data stays absent until Matrix supplies a
    // fresh authoritative projection; unblocking must not invent old content.
    expect(unblockedSnapshot.avatarUrl).toBeUndefined();
    expect(unblockedSnapshot.lastMessagePreview).toBeUndefined();
    expect(unblockedSnapshot.lastMessageSenderId).toBeUndefined();
  });
});
