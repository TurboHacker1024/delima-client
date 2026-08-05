"use client";

import { KeyboardEvent, memo, useMemo, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertCircle,
  Archive,
  AtSign,
  FilePenLine,
  LockKeyhole,
  MessageSquarePlus,
  Search,
  X,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { formatConversationTime } from "./format";
import type { ConversationListItemViewModel } from "./types";
import styles from "./DelimaApp.module.css";

interface ConversationListProps {
  conversations: readonly ConversationListItemViewModel[];
  selectedId?: string;
  loading?: boolean;
  error?: string;
  onOpen(conversationId: string): void;
  onNewConversation?(): void;
  onRetry?(): void;
}

export const ConversationList = memo(function ConversationList({
  conversations,
  selectedId,
  loading,
  error,
  onOpen,
  onNewConversation,
  onRetry,
}: ConversationListProps) {
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<"current" | "archived">("current");
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const normalizedFilter = filter.trim().toLocaleLowerCase();
  const archivedCount = conversations.filter(
    (conversation) => conversation.isArchived,
  ).length;
  const filtered = useMemo(() => {
    const scoped = conversations.filter((conversation) =>
      scope === "archived"
        ? conversation.isArchived
        : !conversation.isArchived,
    );
    if (!normalizedFilter) return scoped;
    return scoped.filter((conversation) => {
      const searchable = [
        conversation.name,
        ...(conversation.participantNames ?? []),
      ].join("\n").toLocaleLowerCase();
      return searchable.includes(normalizedFilter);
    });
  }, [conversations, normalizedFilter, scope]);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let targetIndex: number | undefined;
    if (event.key === "ArrowDown") targetIndex = Math.min(currentIndex + 1, filtered.length - 1);
    if (event.key === "ArrowUp") targetIndex = Math.max(currentIndex - 1, 0);
    if (event.key === "Home") targetIndex = 0;
    if (event.key === "End") targetIndex = filtered.length - 1;
    if (targetIndex === undefined) return;
    event.preventDefault();
    buttonRefs.current.get(filtered[targetIndex]?.id ?? "")?.focus();
  }

  return (
    <section className={styles.conversationListPane} aria-labelledby="conversation-list-title">
      <div className={styles.listHeader}>
        <div>
          <span className={styles.eyebrow}>Messages</span>
          <h1 id="conversation-list-title">Chat</h1>
        </div>
        {onNewConversation ? (
          <button
            className={styles.newConversationButton}
            type="button"
            onClick={onNewConversation}
            aria-label="New conversation"
            title="New conversation"
          >
            <MessageSquarePlus aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className={styles.localFilter}>
        <Search aria-hidden="true" />
        <label className={styles.srOnly} htmlFor="delima-conversation-filter">Filter conversations</label>
        <input
          id="delima-conversation-filter"
          type="search"
          placeholder="Filter conversations"
          autoComplete="off"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
        {filter ? (
          <button type="button" onClick={() => setFilter("")} aria-label="Clear conversation filter" title="Clear filter">
            <X aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className={styles.conversationScopes} aria-label="Conversation view">
        <button type="button" aria-pressed={scope === "current"} onClick={() => setScope("current")}>Recent</button>
        <button type="button" aria-pressed={scope === "archived"} onClick={() => setScope("archived")}><Archive aria-hidden="true" />Archived {archivedCount > 0 ? <span>{archivedCount}</span> : null}</button>
      </div>

      <div className={styles.listScroll}>
        {error ? (
          <div className={styles.inlineState} role="alert">
            <AlertCircle aria-hidden="true" />
            <strong>Couldn’t refresh conversations</strong>
            <p>{error}</p>
            {onRetry ? <button type="button" onClick={onRetry}>Try again</button> : null}
          </div>
        ) : null}

        {loading && conversations.length === 0 ? <ConversationSkeleton /> : null}

        {!loading && !error && conversations.length === 0 ? (
          <div className={styles.emptyList}>
            <Image className={styles.emptyGlyph} src="/delima-orb-256.png" alt="" width={48} height={48} aria-hidden="true" unoptimized />
            <h2>No conversations yet</h2>
            <p>When you join a conversation, it will appear here.</p>
            {onNewConversation ? <button type="button" onClick={onNewConversation}>Start a conversation</button> : null}
          </div>
        ) : null}

        {conversations.length > 0 && filtered.length === 0 ? (
          <div className={styles.emptyList} role="status">
            {scope === "archived" && !normalizedFilter ? <Archive aria-hidden="true" /> : <Search aria-hidden="true" />}
            <h2>{scope === "archived" && !normalizedFilter ? "No archived chats" : "No matches"}</h2>
            <p>{scope === "archived" && !normalizedFilter ? "Chats you leave will appear here when the homeserver retains them." : "Try a different conversation or participant name."}</p>
          </div>
        ) : null}

        {filtered.length > 0 ? (
          <div className={styles.conversationList} role="listbox" aria-label="Conversations">
            {filtered.map((conversation, index) => (
              <ConversationRow
                key={conversation.id}
                ref={(element) => {
                  if (element) buttonRefs.current.set(conversation.id, element);
                  else buttonRefs.current.delete(conversation.id);
                }}
                conversation={conversation}
                selected={conversation.id === selectedId}
                tabIndex={conversation.id === selectedId || (!selectedId && index === 0) ? 0 : -1}
                onOpen={onOpen}
                onKeyDown={(event) => moveFocus(event, index)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
});

interface ConversationRowProps {
  conversation: ConversationListItemViewModel;
  selected: boolean;
  tabIndex: number;
  onOpen(conversationId: string): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void;
  ref?: (element: HTMLButtonElement | null) => void;
}

const ConversationRow = memo(function ConversationRow({
  conversation,
  selected,
  tabIndex,
  onOpen,
  onKeyDown,
  ref,
}: ConversationRowProps) {
  const hasUnread = Boolean(conversation.unreadCount && conversation.unreadCount > 0);
  const hasMention = Boolean(conversation.mentionCount && conversation.mentionCount > 0);
  const updatedAt = conversation.updatedAt;
  const timeLabel = formatConversationTime(updatedAt);
  const preview = conversation.hasDraft
    ? conversation.preview
      ? `Draft · ${conversation.preview}`
      : "Draft saved"
    : conversation.preview || "No messages yet";
  const presenceLabel = conversation.presence === "available"
    ? "Available"
    : conversation.presence === "away"
      ? "Away"
      : conversation.presence === "offline"
        ? "Offline"
        : undefined;

  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={selected}
      aria-label={`${conversation.name}${presenceLabel ? `, ${presenceLabel}` : ""}${hasMention ? `, ${conversation.mentionCount} mentions` : hasUnread ? `, ${conversation.unreadCount} unread` : ""}`}
      className={`${styles.conversationRow} ${selected ? styles.conversationSelected : ""} ${hasUnread ? styles.conversationUnread : ""}`}
      tabIndex={tabIndex}
      onClick={() => onOpen(conversation.id)}
      onKeyDown={onKeyDown}
    >
      <Avatar
        name={conversation.name}
        src={conversation.avatarUrl}
        presence={conversation.presence === "unknown" ? undefined : conversation.presence}
      />
      <span className={styles.conversationCopy}>
        <span className={styles.conversationTopline}>
          <span className={styles.conversationName} title={conversation.name}>
            {conversation.name}
            {conversation.isEncrypted ? <LockKeyhole aria-label="Secure conversation" /> : null}
            {conversation.isArchived ? <Archive aria-label="Archived conversation" /> : null}
          </span>
          {timeLabel && updatedAt !== undefined ? (
            <time dateTime={new Date(updatedAt).toISOString()} suppressHydrationWarning>{timeLabel}</time>
          ) : null}
        </span>
        <span className={styles.conversationBottomline}>
          <span className={`${styles.preview} ${conversation.hasDraft ? styles.draft : ""}`} title={preview}>
            {conversation.hasDraft ? <FilePenLine aria-hidden="true" /> : null}
            {preview}
          </span>
          <span className={styles.rowIndicators}>
            {conversation.hasFailedMessage ? (
              <AlertCircle className={styles.failedIndicator} aria-label="A message failed to send" />
            ) : null}
            {hasMention ? (
              <span className={styles.mentionBadge} aria-label={`${conversation.mentionCount} mentions`}>
                <AtSign aria-hidden="true" />
              </span>
            ) : hasUnread ? (
              <span className={styles.unreadBadge} aria-label={`${conversation.unreadCount} unread messages`}>
                {(conversation.unreadCount ?? 0) > 99 ? "99+" : conversation.unreadCount}
              </span>
            ) : null}
          </span>
        </span>
      </span>
    </button>
  );
});

function ConversationSkeleton() {
  return (
    <div className={styles.skeletonList} aria-label="Loading conversations" aria-busy="true">
      {[0, 1, 2, 3, 4].map((item) => (
        <div className={styles.skeletonRow} key={item} aria-hidden="true">
          <span />
          <div><span /><span /></div>
        </div>
      ))}
    </div>
  );
}
