"use client";

import { KeyboardEvent, memo, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertCircle,
  AtSign,
  FilePenLine,
  LockKeyhole,
  MessageSquarePlus,
  Ellipsis,
  BellOff,
  Search,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { formatConversationTime } from "./format";
import type { ConversationListItemViewModel } from "./types";
import styles from "./DelimaApp.module.css";

interface ConversationListProps {
  conversations: readonly ConversationListItemViewModel[];
  selectedId?: string;
  notificationModes?: Readonly<Record<string, "all" | "mentions" | "off">>;
  globalNotificationMode?: "all" | "mentions" | "off";
  loading?: boolean;
  error?: string;
  onOpen(conversationId: string): void;
  onNewConversation?(): void;
  onRetry?(): void;
  onMuteChange?(id: string, muted: boolean): Promise<void>;
  onOpenDetails?(id: string): void;
}

export const ConversationList = memo(function ConversationList({
  conversations,
  selectedId,
  notificationModes,
  globalNotificationMode,
  loading,
  error,
  onOpen,
  onNewConversation,
  onRetry,
  onMuteChange,
  onOpenDetails,
}: ConversationListProps) {
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const active = useMemo(() => conversations.filter(({ isArchived }) => !isArchived), [conversations]);
  const hasSelection = active.some(({ id }) => id === selectedId);
  const filtered = active;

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

      <div className={styles.listScroll}>
        {error ? (
          <div className={styles.inlineState} role="alert">
            <AlertCircle aria-hidden="true" />
            <strong>Couldn’t refresh conversations</strong>
            <p>{error}</p>
            {onRetry ? <button type="button" onClick={onRetry}>Try again</button> : null}
          </div>
        ) : null}

        {loading && active.length === 0 ? <ConversationSkeleton /> : null}

        {!loading && !error && active.length === 0 ? (
          <div className={styles.emptyList}>
            <Image className={styles.emptyGlyph} src="/delima-orb-256.png" alt="" width={48} height={48} aria-hidden="true" unoptimized />
            <h2>No conversations yet</h2>
            <p>When you join a conversation, it will appear here.</p>
            {onNewConversation ? <button type="button" onClick={onNewConversation}>Start a conversation</button> : null}
          </div>
        ) : null}

        {active.length > 0 && filtered.length === 0 ? (
          <div className={styles.emptyList} role="status">
            <Search aria-hidden="true" />
            <h2>No matches</h2>
            <p>Try a different conversation or participant name.</p>
          </div>
        ) : null}

        {filtered.length > 0 ? (
          <div className={styles.conversationList} role="listbox" aria-label="Conversations">
            {filtered.map((conversation, index) => (
              <ConversationRow
                key={conversation.id}
                onMuteChange={onMuteChange}
                onOpenDetails={onOpenDetails}
                ref={(element) => {
                  if (element) buttonRefs.current.set(conversation.id, element);
                  else buttonRefs.current.delete(conversation.id);
                }}
                conversation={conversation}
                muted={(notificationModes?.[conversation.id] ?? (conversation.isMuted ? "off" : globalNotificationMode ?? "all")) !== "all"}
                selected={conversation.id === selectedId}
                tabIndex={conversation.id === selectedId || (!hasSelection && index === 0) ? 0 : -1}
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
  muted: boolean;
  tabIndex: number;
  onOpen(conversationId: string): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void;
  onMuteChange?(id: string, muted: boolean): Promise<void>;
  onOpenDetails?(id: string): void;
  ref?: (element: HTMLButtonElement | null) => void;
}

const ConversationRow = memo(function ConversationRow({
  conversation,
  selected,
  muted,
  tabIndex,
  onOpen,
  onKeyDown,
  onMuteChange,
  onOpenDetails,
  ref,
}: ConversationRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => { if (!rowRef.current?.contains(event.target as Node)) setMenuOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen]);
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
      ? "Idle"
      : conversation.presence === "offline"
        ? "Offline"
        : conversation.presence === "dnd" ? "Do not disturb" : undefined;

  return (
    <div ref={rowRef} className={styles.conversationRowWrap} role="none" onContextMenu={onMuteChange ? (event) => { event.preventDefault(); setMenuOpen(true); } : undefined} onKeyDown={(event) => { if (event.key === "Escape") { setMenuOpen(false); rowRef.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus(); } }}>
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={selected}
      aria-label={`${conversation.name}${presenceLabel ? `, ${presenceLabel}` : ""}${muted ? ", notifications limited" : ""}${hasMention ? `, ${conversation.mentionCount} mentions` : hasUnread ? `, ${conversation.unreadCount} unread` : ""}`}
      className={`${styles.conversationRow} ${selected ? styles.conversationSelected : ""} ${hasUnread ? styles.conversationUnread : ""}`}
      tabIndex={tabIndex}
      onClick={() => onOpen(conversation.id)}
      onKeyDown={onKeyDown}
    >
      <span className={styles.chatAvatarWrap}>
        <Avatar
          name={conversation.name}
          src={conversation.avatarUrl}
          presence={conversation.presence === "unknown" ? undefined : conversation.presence}
        />
        {muted ? <span className={styles.mutedIndicator} title="Notifications limited"><BellOff aria-hidden="true" /></span> : null}
      </span>
      <span className={styles.conversationCopy}>
        <span className={styles.conversationTopline}>
          <span className={styles.conversationName} title={conversation.name}>
            {conversation.name}
            {conversation.isEncrypted ? <LockKeyhole aria-label="Secure conversation" /> : null}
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
    {onMuteChange ? <button ref={menuButtonRef} type="button" className={styles.conversationMenuButton} aria-label={`More options for ${conversation.name}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><Ellipsis aria-hidden="true" /></button> : null}
    {menuOpen && onMuteChange ? <div className={styles.conversationQuickMenu} role="menu" aria-label={`Options for ${conversation.name}`}>
      <button type="button" role="menuitem" disabled={busy} onClick={() => { setBusy(true); setError(false); void onMuteChange(conversation.id, !muted).then(() => { setMenuOpen(false); menuButtonRef.current?.focus(); }).catch(() => setError(true)).finally(() => setBusy(false)); }}>{busy ? "Saving…" : muted ? "Unmute notifications" : "Mute notifications (mentions only)"}</button>
      {onOpenDetails ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onOpenDetails(conversation.id); }}>Chat details</button> : null}
      {error ? <span role="alert">Couldn’t update notifications. Try again.</span> : null}
    </div> : null}
    </div>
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
