import {
  compareNormalizedText,
  normalizeSearchText,
  tokenizeSearch,
} from "../lib/text";
import type { Conversation } from "./models";

export interface ConversationSortOptions {
  /**
   * When supplied, known conversations retain this order. This lets a UI freeze
   * the list during keyboard interaction without losing newly arrived rooms.
   */
  readonly frozenOrder?: readonly string[];
}

/**
 * Merges the SDK's pre-sync room cache into Delima's restored summaries without
 * treating a partial SDK snapshot as authoritative. The SDK cache can contain
 * fewer rooms, lazily loaded member data, or no recent timeline at all while
 * the prepared sync is still being assembled.
 */
export function mergeConversationCacheSnapshot(
  restored: readonly Conversation[],
  cached: readonly Conversation[],
): Conversation[] {
  const restoredById = new Map(
    restored.map((conversation) => [conversation.id, conversation]),
  );
  const cachedById = new Map(
    cached.map((conversation) => [conversation.id, conversation]),
  );

  const merged = restored.map((previous) => {
    const incoming = cachedById.get(previous.id);
    if (!incoming) return previous;

    const previousActivity = Number.isFinite(previous.lastActivityAt)
      ? previous.lastActivityAt
      : undefined;
    const incomingActivity = Number.isFinite(incoming.lastActivityAt)
      ? incoming.lastActivityAt
      : undefined;
    const retainPreviousActivity =
      previousActivity !== undefined &&
      (incomingActivity === undefined || previousActivity > incomingActivity);
    const incomingLargeRoster =
      typeof incoming.participantCount === "number" &&
      incoming.participantCount > 10;
    const retainCompleteRoster =
      !incomingLargeRoster &&
      previous.membersComplete === true && incoming.membersComplete !== true;
    const retainLongerPartialRoster =
      !incomingLargeRoster &&
      previous.membersComplete !== true &&
      incoming.membersComplete !== true &&
      previous.participantNames.length > incoming.participantNames.length;

    return {
      ...previous,
      ...incoming,
      name:
        incoming.name === "Unnamed conversation" &&
        previous.name !== "Unnamed conversation"
          ? previous.name
          : incoming.name,
      participantCount:
        incoming.participantCount ?? previous.participantCount,
      membersComplete: incomingLargeRoster
        ? false
        : retainCompleteRoster
          ? true
          : incoming.membersComplete ?? previous.membersComplete,
      participantNames:
        incomingLargeRoster
          ? []
          : retainCompleteRoster || retainLongerPartialRoster
          ? previous.participantNames
          : incoming.participantNames.length > 0
            ? incoming.participantNames
            : previous.participantNames,
      lastActivityAt: retainPreviousActivity
        ? previousActivity
        : incomingActivity,
      lastMessagePreview: retainPreviousActivity
        ? previous.lastMessagePreview
        : incoming.lastMessagePreview,
      hasFailedSend: previous.hasFailedSend || incoming.hasFailedSend,
    };
  });

  for (const conversation of cached) {
    if (!restoredById.has(conversation.id)) merged.push(conversation);
  }
  return merged;
}

/**
 * A prepared room list is authoritative for membership and counters, but an
 * empty/partial timeline window is not proof that an already-known recent
 * event disappeared. Retain only newer recency metadata until the targeted
 * summary hydrator either finds the event or confirms the room is empty.
 */
export function mergePreparedConversationSnapshot(
  previous: readonly Conversation[],
  prepared: readonly Conversation[],
): Conversation[] {
  const previousById = new Map(
    previous.map((conversation) => [conversation.id, conversation]),
  );
  return prepared.map((incoming) => {
    const existing = previousById.get(incoming.id);
    if (!existing || existing.lastActivityAt === undefined) return incoming;
    if (
      incoming.lastActivityAt !== undefined &&
      incoming.lastActivityAt >= existing.lastActivityAt
    ) {
      return incoming;
    }
    const merged: Conversation = {
      ...incoming,
      lastActivityAt: existing.lastActivityAt,
    };
    if (existing.lastMessagePreview !== undefined) {
      return {
        ...merged,
        lastMessagePreview: existing.lastMessagePreview,
      };
    }
    // The retained timestamp and preview are one logical summary. Keeping an
    // older prepared preview beside a newer restored timestamp misrepresents
    // which event last updated the room (and is common when encrypted cache
    // policy deliberately omitted the restored preview).
    const withoutStalePreview = { ...merged };
    delete withoutStalePreview.lastMessagePreview;
    return withoutStalePreview;
  });
}

function compareConversationRecency(
  left: Conversation,
  right: Conversation,
): number {
  const leftTime = Number.isFinite(left.lastActivityAt)
    ? left.lastActivityAt!
    : Number.NEGATIVE_INFINITY;
  const rightTime = Number.isFinite(right.lastActivityAt)
    ? right.lastActivityAt!
    : Number.NEGATIVE_INFINITY;
  if (leftTime !== rightTime) return rightTime - leftTime;

  const byName = compareNormalizedText(left.name, right.name);
  if (byName !== 0) return byName;
  return compareNormalizedText(left.id, right.id);
}

export function sortConversations(
  conversations: readonly Conversation[],
  options: ConversationSortOptions = {},
): Conversation[] {
  const originalIndex = new Map(
    conversations.map((conversation, index) => [conversation.id, index]),
  );
  const frozenIndex = new Map(
    options.frozenOrder?.map((id, index) => [id, index]) ?? [],
  );

  return [...conversations].sort((left, right) => {
    const leftFrozen = frozenIndex.get(left.id);
    const rightFrozen = frozenIndex.get(right.id);
    if (leftFrozen !== undefined && rightFrozen !== undefined) {
      return leftFrozen - rightFrozen;
    }
    if (leftFrozen !== undefined) return -1;
    if (rightFrozen !== undefined) return 1;

    const compared = compareConversationRecency(left, right);
    if (compared !== 0) return compared;
    return (originalIndex.get(left.id) ?? 0) - (originalIndex.get(right.id) ?? 0);
  });
}

export interface ConversationFilterOptions {
  readonly includeAliases?: boolean;
  readonly includeParticipants?: boolean;
  readonly memberships?: readonly Conversation["membership"][];
}

/** All query tokens must match at least one locally loaded conversation field. */
export function filterConversations(
  conversations: readonly Conversation[],
  query: string,
  options: ConversationFilterOptions = {},
): Conversation[] {
  const tokens = tokenizeSearch(query);
  const memberships = options.memberships
    ? new Set(options.memberships)
    : undefined;

  return conversations.filter((conversation) => {
    if (memberships && !memberships.has(conversation.membership)) return false;
    if (tokens.length === 0) return true;

    const fields = [conversation.name];
    if (options.includeAliases !== false && conversation.canonicalAlias) {
      fields.push(conversation.canonicalAlias);
    }
    if (options.includeParticipants !== false) {
      fields.push(...conversation.participantNames);
    }
    const haystack = normalizeSearchText(fields.join("\n"));
    return tokens.every((token) => haystack.includes(token));
  });
}

/**
 * Replaces values while retaining the visible order. Call with allowReorder
 * after interaction ends to apply normal activity ordering.
 */
export function mergeConversationList(
  previous: readonly Conversation[],
  next: readonly Conversation[],
  allowReorder: boolean,
): Conversation[] {
  if (allowReorder) return sortConversations(next);
  return sortConversations(next, { frozenOrder: previous.map(({ id }) => id) });
}
