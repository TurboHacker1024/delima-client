"use client";

import {
  AlertCircle,
  AtSign,
  Bell,
  Check,
  ChevronRight,
  LoaderCircle,
  MailPlus,
  MessageCircle,
  Reply,
  X,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { formatConversationTime } from "./format";
import type { ActivityItemViewModel } from "./types";
import styles from "./DelimaApp.module.css";

interface ActivityViewProps {
  items: readonly ActivityItemViewModel[];
  onOpenConversation(conversationId: string, messageId?: string): void;
  onAcceptInvitation?(conversationId: string): Promise<void>;
  onDeclineInvitation?(conversationId: string): Promise<void>;
}

interface InvitationListProps extends Pick<ActivityViewProps, "items" | "onAcceptInvitation" | "onDeclineInvitation"> {
  onResponded?(action: "accept" | "decline"): void;
}

export function InvitationList({ items, onAcceptInvitation, onDeclineInvitation, onResponded }: InvitationListProps) {
  const [busyInvitation, setBusyInvitation] = useState<string>();
  const [invitationError, setInvitationError] = useState<string>();

  async function respond(conversationId: string, action: "accept" | "decline") {
    const handler = action === "accept" ? onAcceptInvitation : onDeclineInvitation;
    if (!handler || busyInvitation) return;
    setBusyInvitation(`${conversationId}:${action}`);
    setInvitationError(undefined);
    try {
      await handler(conversationId);
      onResponded?.(action);
    } catch {
      setInvitationError(`The invitation couldn’t be ${action === "accept" ? "accepted" : "declined"}. Try again.`);
    } finally {
      setBusyInvitation(undefined);
    }
  }

  return <>
    {invitationError ? <p className={styles.activityError} role="alert"><AlertCircle aria-hidden="true" />{invitationError}</p> : null}
    <div className={styles.activityList}>
      {items.map((item) => {
        const roomId = item.conversationId;
        if (!roomId) return null;
        return (
          <article className={`${styles.activityItem} ${styles.invitationItem}`} key={item.id}>
            <ActivityContent item={item} />
            <span className={styles.invitationActions}>
              {onDeclineInvitation ? <button type="button" disabled={Boolean(busyInvitation)} onClick={() => void respond(roomId, "decline")}>{busyInvitation === `${roomId}:decline` ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <X aria-hidden="true" />}Decline</button> : null}
              {onAcceptInvitation ? <button type="button" className={styles.invitationAccept} disabled={Boolean(busyInvitation)} onClick={() => void respond(roomId, "accept")}>{busyInvitation === `${roomId}:accept` ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <Check aria-hidden="true" />}Accept</button> : null}
            </span>
          </article>
        );
      })}
    </div>
  </>;
}

export function ActivityView({ items, onOpenConversation, onAcceptInvitation, onDeclineInvitation }: ActivityViewProps) {
  const invitations = items.filter((item) => item.kind === "invitation");
  const recent = items.filter((item) => item.kind !== "invitation");
  return (
    <main className={styles.sectionView} aria-labelledby="activity-title">
      <header className={styles.sectionHeader}>
        <div>
          <span className={styles.eyebrow}>Updates</span>
          <h1 id="activity-title">Activity</h1>
          <p>Messages, mentions, replies, invitations, and delivery problems.</p>
        </div>
      </header>
      <div className={styles.sectionScroll}>
        {invitations.length ? (
          <section className={styles.activityInvitations} aria-labelledby="activity-invites-title">
            <h2 id="activity-invites-title">Pending invitations</h2>
            <InvitationList items={invitations} onAcceptInvitation={onAcceptInvitation} onDeclineInvitation={onDeclineInvitation} />
          </section>
        ) : null}
        {items.length === 0 ? (
          <div className={styles.largeEmpty}>
            <span className={styles.emptyGlyph} aria-hidden="true"><Bell /></span>
            <h2>You’re all caught up</h2>
            <p>New mentions and important conversation updates will appear here.</p>
          </div>
        ) : recent.length ? (
          <div className={styles.activityList} aria-label="Recent activity">
            {recent.map((item) => {
              const content = <ActivityContent item={item} />;
              return item.conversationId ? (
                <button
                  type="button"
                  className={`${styles.activityItem} ${item.isUnread ? styles.activityUnread : ""}`}
                  key={item.id}
                  onClick={() => onOpenConversation(item.conversationId!, item.messageId)}
                >
                  {content}
                  <ChevronRight className={styles.activityChevron} aria-hidden="true" />
                </button>
              ) : (
                <article className={`${styles.activityItem} ${item.isUnread ? styles.activityUnread : ""}`} key={item.id}>
                  {content}
                </article>
              );
            })}
          </div>
        ) : null}
      </div>
    </main>
  );
}

function ActivityContent({ item }: { item: ActivityItemViewModel }) {
  return (
    <>
      <span className={`${styles.activityIcon} ${styles[`activity_${item.kind}`]}`} aria-hidden="true">
        <ActivityIcon kind={item.kind} />
      </span>
      <span className={styles.activityCopy}>
        <span className={styles.activityTitle}>{item.title}</span>
        <span className={styles.activityDescription}>{item.description}</span>
      </span>
      {item.timestamp ? (
        <time dateTime={new Date(item.timestamp).toISOString()} suppressHydrationWarning>{formatConversationTime(item.timestamp)}</time>
      ) : null}
    </>
  );
}

function ActivityIcon({ kind }: { kind: ActivityItemViewModel["kind"] }) {
  switch (kind) {
    case "mention": return <AtSign />;
    case "message": return <MessageCircle />;
    case "reply": return <Reply />;
    case "failed-send": return <AlertCircle />;
    case "connection": return <WifiOff />;
    case "invitation": return <MailPlus />;
    default: return <Bell />;
  }
}
