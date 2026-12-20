import { useEffect, useMemo, useState } from "react";
import type { ConversationViewModel, DelimaActions, UserDirectoryItemViewModel } from "./types";

interface MentionToken {
  start: number;
  end: number;
  query: string;
}

function tokenAt(textarea: HTMLTextAreaElement): MentionToken | undefined {
  const { value, selectionStart: caret, selectionEnd } = textarea;
  if (caret !== selectionEnd) return;
  const match = /(?:^|[\s([{])@([^\s@:,!?()[\]{}]*)$/u.exec(value.slice(0, caret));
  if (!match) return;
  const query = match[1];
  const rest = /^[\p{L}\p{N}_=-]*/u.exec(value.slice(caret))?.[0] ?? "";
  if (value[caret + rest.length] === ":") return;
  return { start: caret - query.length - 1, end: caret + rest.length, query: query.toLowerCase() };
}

export function useMentions(
  conversation: ConversationViewModel,
  currentUserId: string,
  blockedUserIds?: readonly string[],
  loadMembers?: DelimaActions["onLoadMentionCandidates"],
) {
  const [token, setToken] = useState<MentionToken>();
  const [index, setIndex] = useState(0);
  const [roster, setRoster] = useState<readonly UserDirectoryItemViewModel[]>();
  const { id, messages, participantPresence, blockedParticipantIds } = conversation;
  const needsRoster = Boolean(token && !roster &&
    (!conversation.membersComplete || !participantPresence?.length));
  useEffect(() => {
    if (!needsRoster || !loadMembers) return;
    let cancelled = false;
    void loadMembers(id).then((people) => {
      if (!cancelled && people.length) setRoster(people);
    }).catch(() => { /* Keep the locally available suggestions. */ });
    return () => { cancelled = true; };
  }, [id, needsRoster, loadMembers]);

  // Keep ordinary typing independent of the room roster and timeline length.
  const active = Boolean(token);
  const people = useMemo(() => {
    if (!active) return [];
    const excluded = new Set([currentUserId, ...(blockedUserIds ?? []), ...(blockedParticipantIds ?? [])]);
    const candidates = new Map<string, UserDirectoryItemViewModel>();
    for (const { userId, name, avatarUrl } of participantPresence ?? []) {
      if (!excluded.has(userId)) candidates.set(userId, { userId, displayName: name, avatarUrl });
    }
    if (!conversation.membersComplete || !participantPresence?.length) {
      // Preserve recent speakers at the top when the lazy roster arrives.
      const joined = roster && new Set(roster.map(({ userId }) => userId));
      for (const message of messages.slice(-100).reverse()) {
        const { senderId: userId, senderName: displayName, senderAvatarUrl: avatarUrl } = message;
        if (joined && !joined.has(userId)) continue;
        if (!message.isOwn && !excluded.has(userId) && !candidates.has(userId)) {
          candidates.set(userId, { userId, displayName, avatarUrl });
        }
      }
    }
    for (const person of roster ?? []) {
      if (!excluded.has(person.userId) && !candidates.has(person.userId)) candidates.set(person.userId, person);
    }
    return Array.from(candidates.values(), (person) => ({
      ...person,
      search: `${person.displayName ?? ""} ${person.userId.slice(1)}`.toLowerCase(),
    }));
  }, [active, blockedParticipantIds, blockedUserIds, conversation.membersComplete, currentUserId, messages, participantPresence, roster]);

  const options = useMemo(() => {
    if (!token) return [];
    const results = [];
    for (const person of people) {
      if (person.search.includes(token.query)) results.push(person);
      if (results.length === 6) break;
    }
    return results;
  }, [people, token]);

  function update(textarea: HTMLTextAreaElement) {
    setToken(tokenAt(textarea));
    setIndex(0);
  }

  return {
    token, options, update, index: Math.min(index, options.length - 1),
    move: (delta: number) => setIndex((current) => (current + delta + options.length) % options.length),
    close: () => setToken(undefined),
  };
}
