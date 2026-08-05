import { normalizeSearchText, tokenizeSearch } from "../lib/text";
import type { Conversation } from "./models";

export type ConversationSearchMatch = "name" | "alias" | "participant";

export interface ConversationSearchResult {
  readonly conversation: Conversation;
  readonly score: number;
  readonly matchedOn: readonly ConversationSearchMatch[];
}

function fieldScore(field: string, query: string, tokens: readonly string[]): number {
  const value = normalizeSearchText(field);
  if (!value) return 0;
  if (value === query) return 1_000;
  if (value.startsWith(query)) return 800;
  if (value.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query))) {
    return 650;
  }
  if (value.includes(query)) return 500;
  if (tokens.every((token) => value.includes(token))) return 350;
  return 0;
}

export function searchConversations(
  conversations: readonly Conversation[],
  rawQuery: string,
  limit = 20,
): ConversationSearchResult[] {
  const query = normalizeSearchText(rawQuery);
  const tokens = tokenizeSearch(rawQuery);
  if (!query || limit <= 0) return [];

  return conversations
    .map((conversation): ConversationSearchResult | undefined => {
      const nameScore = fieldScore(conversation.name, query, tokens);
      const aliasScore = conversation.canonicalAlias
        ? fieldScore(
            conversation.canonicalAlias.replace(/^#/, "").split(":")[0] ?? "",
            query,
            tokens,
          )
        : 0;
      const participantScore = Math.max(
        0,
        ...conversation.participantNames.map((participant) =>
          fieldScore(participant, query, tokens),
        ),
      );
      const score = Math.max(nameScore, aliasScore - 25, participantScore - 50);
      if (score <= 0) return undefined;

      const matchedOn: ConversationSearchMatch[] = [];
      if (nameScore > 0) matchedOn.push("name");
      if (aliasScore > 0) matchedOn.push("alias");
      if (participantScore > 0) matchedOn.push("participant");
      return { conversation, score, matchedOn };
    })
    .filter((result): result is ConversationSearchResult => result !== undefined)
    .sort((left, right) => {
      if (left.score !== right.score) return right.score - left.score;
      const leftActivity = left.conversation.lastActivityAt ?? 0;
      const rightActivity = right.conversation.lastActivityAt ?? 0;
      if (leftActivity !== rightActivity) return rightActivity - leftActivity;
      if (left.conversation.name !== right.conversation.name) {
        return left.conversation.name.localeCompare(right.conversation.name);
      }
      return left.conversation.id.localeCompare(right.conversation.id);
    })
    .slice(0, limit);
}
