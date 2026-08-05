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

export function ActivityView({ items, onOpenConversation, onAcceptInvitation, onDeclineInvitation }: ActivityViewProps) {
  const [busyInvitation, setBusyInvitation] = useState<string>();
  const [invitationError, setInvitationError] = useState<string>();

  async function respond(conversationId: string, action: "accept" | "decline") {
    const handler = action === "accept" ? onAcceptInvitation : onDeclineInvitation;
    if (!handler || busyInvitation) return;
    setBusyInvitation(`${conversationId}:${action}`);
    setInvitationError(undefined);
    try {
      await handler(conversationId);
    } catch {
      setInvitationError(`The invitation couldn’t be ${action === "accept" ? "accepted" : "declined"}. Try again.`);
    } finally {
      setBusyInvitation(undefined);
    }
  }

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
        {invitationError ? <p className={styles.activityError} role="alert"><AlertCircle aria-hidden="true" />{invitationError}</p> : null}
        {items.length === 0 ? (
          <div className={styles.largeEmpty}>
            <span className={styles.emptyGlyph} aria-hidden="true"><Bell /></span>
            <h2>You’re all caught up</h2>
            <p>New mentions and important conversation updates will appear here.</p>
          </div>
        ) : (
          <div className={styles.activityList} aria-label="Recent activity">
            {items.map((item) => {
              const content = <ActivityContent item={item} />;
              if (item.kind === "invitation" && item.conversationId && (onAcceptInvitation || onDeclineInvitation)) {
                const acceptBusy = busyInvitation === `${item.conversationId}:accept`;
                const declineBusy = busyInvitation === `${item.conversationId}:decline`;
                return (
                  <article className={`${styles.activityItem} ${styles.invitationItem} ${item.isUnread ? styles.activityUnread : ""}`} key={item.id}>
                    {content}
                    <span className={styles.invitationActions}>
                      {onDeclineInvitation ? <button type="button" disabled={Boolean(busyInvitation)} onClick={() => void respond(item.conversationId!, "decline")}>{declineBusy ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <X aria-hidden="true" />}Decline</button> : null}
                      {onAcceptInvitation ? <button type="button" className={styles.invitationAccept} disabled={Boolean(busyInvitation)} onClick={() => void respond(item.conversationId!, "accept")}>{acceptBusy ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <Check aria-hidden="true" />}Accept</button> : null}
                    </span>
                  </article>
                );
              }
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
        )}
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
