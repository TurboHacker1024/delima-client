import type { Conversation, TimelineMessage } from "./models";

const MATRIX_USER_ID = /^@[^\s:]+:[^\s]+$/u;

/**
 * Matrix calls this feature "ignoring". Delima presents it as blocking and
 * keeps the normalized IDs in a set so every hot-path privacy check is O(1).
 */
export function normalizeBlockedUserIds(
  userIds: Iterable<string> | null | undefined,
): ReadonlySet<string> {
  const normalized = new Set<string>();
  for (const value of userIds ?? []) {
    const userId = typeof value === "string" ? value.trim() : "";
    if (MATRIX_USER_ID.test(userId)) normalized.add(userId);
  }
  return normalized;
}

export function serializeBlockedUserIds(userIds: ReadonlySet<string>): string {
  return JSON.stringify([...userIds].sort());
}

export function parseBlockedUserIds(value: unknown): ReadonlySet<string> {
  if (typeof value !== "string") return new Set();
  try {
    const parsed: unknown = JSON.parse(value);
    return normalizeBlockedUserIds(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function filteredReaction(
  reaction: NonNullable<TimelineMessage["reactions"]>[number],
  blocked: ReadonlySet<string>,
) {
  const senderIds = reaction.senderIds.filter(
    (senderId) => !blocked.has(senderId),
  );
  if (senderIds.length === 0) return undefined;
  return {
    ...reaction,
    senderIds,
    count: senderIds.length,
  };
}

/**
 * Defense-in-depth filtering for cache/application boundaries. Matrix adapter
 * projections already omit blocked senders; this also scrubs older persisted
 * rows created before Delima understood m.ignored_user_list.
 */
export function filterBlockedTimeline(
  messages: readonly TimelineMessage[],
  blocked: ReadonlySet<string>,
): TimelineMessage[] {
  if (blocked.size === 0) return [...messages];
  return messages
    .filter((message) => !blocked.has(message.senderId))
    .map((message) => {
      const reactions = message.reactions
        ?.map((reaction) => filteredReaction(reaction, blocked))
        .filter(
          (
            reaction,
          ): reaction is NonNullable<typeof reaction> => reaction !== undefined,
        );
      const readBy = message.readBy?.filter(
        ({ userId }) => !blocked.has(userId),
      );
      const hidesReply =
        message.reply &&
        (message.reply.senderId === undefined ||
          blocked.has(message.reply.senderId));
      return {
        ...message,
        ...(reactions?.length ? { reactions } : { reactions: undefined }),
        ...(readBy?.length ? { readBy } : { readBy: undefined }),
        ...(hidesReply
          ? {
              reply: {
                targetEventId: message.reply!.targetEventId,
                state: "unavailable" as const,
                preview: "Original message unavailable",
                canJumpToEvent: false,
              },
            }
          : {}),
      };
    });
}

/** Removes transient/profile-derived blocked data from cached room summaries. */
export function filterBlockedConversation(
  conversation: Conversation,
  blocked: ReadonlySet<string>,
  options: { readonly conservativeCounts?: boolean } = {},
): Conversation {
  const blockedParticipantIds = [
    ...new Set([
      ...(conversation.blockedParticipantIds ?? []),
      ...(conversation.participantPresence ?? []).map(({ userId }) => userId),
      ...(conversation.lastMessageSenderId
        ? [conversation.lastMessageSenderId]
        : []),
      ...(conversation.directUserId ? [conversation.directUserId] : []),
    ].filter((userId) => blocked.has(userId))),
  ].sort();
  const lastMessageWasBlocked = Boolean(
    conversation.lastMessageSenderId &&
      blocked.has(conversation.lastMessageSenderId),
  );
  const participantPresence = conversation.participantPresence?.filter(
    ({ userId }) => !blocked.has(userId),
  );
  const typingParticipants = conversation.typingParticipants?.filter(
    ({ userId }) => !blocked.has(userId),
  );
  const blockedMembershipUnknown = Boolean(
    blocked.size > 0 &&
      blockedParticipantIds.length === 0 &&
      (conversation.blockedMembershipUnknown === true ||
        (!conversation.directUserId && conversation.membersComplete !== true)),
  );
  const hideCounts =
    lastMessageWasBlocked ||
    blockedMembershipUnknown ||
    Boolean(options.conservativeCounts && blockedParticipantIds.length > 0);
  const hideLastMessage =
    lastMessageWasBlocked ||
    Boolean(
      options.conservativeCounts &&
        blockedParticipantIds.length > 0 &&
        !conversation.lastMessageSenderId,
    );
  const hideAvatar =
    blockedParticipantIds.length > 0 &&
    (conversation.isDirect === true || conversation.participantCount === 2);
  const privacySafe = { ...conversation };
  for (const key of [
    "participantPresence",
    "typingParticipants",
    "blockedParticipantIds",
    "blockedMembershipUnknown",
    "lastMessagePreview",
    "lastActivityAt",
    "lastMessageSenderId",
    "avatarUrl",
  ] as const) {
    Reflect.deleteProperty(privacySafe, key);
  }
  return {
    ...privacySafe,
    ...(participantPresence?.length ? { participantPresence } : {}),
    ...(typingParticipants?.length ? { typingParticipants } : {}),
    ...(blockedParticipantIds.length ? { blockedParticipantIds } : {}),
    ...(blockedMembershipUnknown ? { blockedMembershipUnknown: true } : {}),
    unreadCount: hideCounts ? 0 : conversation.unreadCount,
    mentionCount: hideCounts ? 0 : conversation.mentionCount,
    ...(!hideLastMessage && conversation.lastMessagePreview !== undefined
      ? { lastMessagePreview: conversation.lastMessagePreview }
      : {}),
    ...(!hideLastMessage && conversation.lastActivityAt !== undefined
      ? { lastActivityAt: conversation.lastActivityAt }
      : {}),
    ...(!hideLastMessage && conversation.lastMessageSenderId !== undefined
      ? { lastMessageSenderId: conversation.lastMessageSenderId }
      : {}),
    ...(!hideAvatar && conversation.avatarUrl !== undefined
      ? { avatarUrl: conversation.avatarUrl }
      : {}),
  };
}

export function roomContainsBlockedParticipant(
  conversation: Pick<Conversation, "blockedParticipantIds">,
): boolean {
  return Boolean(conversation.blockedParticipantIds?.length);
}

export function isBlockedDirectConversation(
  conversation: Pick<
    Conversation,
    "blockedParticipantIds" | "participantCount" | "membership" | "isDirect"
  >,
): boolean {
  return (
    conversation.membership === "joined" &&
    (conversation.isDirect === true || conversation.participantCount === 2) &&
    Boolean(conversation.blockedParticipantIds?.length)
  );
}

export function isDirectConversationPrivacyRestricted(
  conversation: Pick<
    Conversation,
    | "blockedMembershipUnknown"
    | "blockedParticipantIds"
    | "participantCount"
    | "membership"
    | "isDirect"
  >,
): boolean {
  return (
    isBlockedDirectConversation(conversation) ||
    (conversation.membership === "joined" &&
      (conversation.isDirect === true || conversation.participantCount === 2) &&
      conversation.blockedMembershipUnknown === true)
  );
}
