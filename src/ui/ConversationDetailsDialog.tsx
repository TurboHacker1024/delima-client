"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, Bell, Check, LoaderCircle, LockKeyhole, ShieldAlert, UserPlus, Users, UserX, X } from "lucide-react";
import { Avatar } from "./Avatar";
import { UserPicker } from "./UserPicker";
import { type WatchRoomPower, useMemberModerationMenu } from "./MemberModerationMenu";
import { RoomModeration } from "./RoomModeration";
import type { ModerationMember, RoomModerationAction, RoomModerationView } from "@/src/domain/room-moderation";
import { useModalFocus } from "./useModalFocus";
import type {
  ConversationViewModel,
  NotificationMode,
  UserDirectoryItemViewModel,
} from "./types";
import styles from "./DelimaApp.module.css";

interface ConversationDetailsDialogProps {
  conversation: ConversationViewModel;
  notificationMode: NotificationMode | "default";
  onClose(): void;
  onSearchUsers?(query: string): Promise<readonly UserDirectoryItemViewModel[]>;
  onInviteUser?(userId: string): Promise<void>;
  onLeaveRoom?(): Promise<void>;
  onReadRoomModeration?(): Promise<RoomModerationView>;
  onReadRoomMemberModeration?(userId: string): Promise<ModerationMember | undefined>;
  onWatchRoomPower?: WatchRoomPower;
  onModerateRoom?(action: RoomModerationAction): Promise<void>;
  onNotificationModeChange?(mode: NotificationMode | "default"): void | Promise<void>;
  onSetUserBlocked?(userId: string, blocked: boolean): Promise<void>;
}

const roomModes: readonly { value: NotificationMode | "default"; label: string; detail: string }[] = [
  { value: "default", label: "Use global setting", detail: "Follow your main notification preference" },
  { value: "all", label: "All messages", detail: "Alert for every new message" },
  { value: "mentions", label: "Mentions only", detail: "Alert only when someone mentions you" },
  { value: "off", label: "Notifications off", detail: "Do not show alerts for this conversation" },
];

export function ConversationDetailsDialog({
  conversation,
  notificationMode,
  onClose,
  onSearchUsers,
  onInviteUser,
  onLeaveRoom,
  onReadRoomModeration,
  onReadRoomMemberModeration,
  onWatchRoomPower,
  onModerateRoom,
  onNotificationModeChange,
  onSetUserBlocked,
}: ConversationDetailsDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [inviting, setInviting] = useState<string>();
  const [savedInvite, setSavedInvite] = useState<string>();
  const [error, setError] = useState<string>();
  const [savingMode, setSavingMode] = useState(false);
  const [unblocking, setUnblocking] = useState(false);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const moderation = useMemberModerationMenu(onReadRoomMemberModeration, onModerateRoom, onWatchRoomPower);
  const blockedParticipantIds = conversation.blockedParticipantIds ?? [];
  const participantNames = conversation.participantNames ?? [];
  const participantPresence = new Map(
    (conversation.participantPresence ?? []).map((participant) => [
      participant.name,
      participant,
    ]),
  );
  const participantCount = conversation.participantCount;
  const currentAccountIncluded = !conversation.isReadOnly;
  const completeSmallRoster =
    conversation.membersComplete === true &&
    participantCount !== undefined &&
    participantCount <= 10 &&
    participantNames.length ===
      Math.max(0, participantCount - (currentAccountIncluded ? 1 : 0));
  const participantHeading = participantCount === undefined
    ? conversation.isReadOnly
      ? "Archived participants"
      : "Participants"
    : conversation.isReadOnly
      ? `Current participants (${participantCount})`
      : `Participants (${participantCount})`;

  useModalFocus(dialogRef, inviting || leaving ? undefined : onClose);

  async function leaveRoom() {
    if (!onLeaveRoom || leaving) return;
    setLeaving(true);
    setError(undefined);
    try {
      await onLeaveRoom();
      onClose();
    } catch {
      setError("The room couldn’t be left. Try again when you’re connected.");
    } finally {
      setLeaving(false);
    }
  }

  async function invite(user: UserDirectoryItemViewModel) {
    if (!onInviteUser || inviting) return;
    setInviting(user.userId);
    setError(undefined);
    setSavedInvite(undefined);
    try {
      await onInviteUser(user.userId);
      setSavedInvite(user.displayName ?? user.userId);
    } catch {
      setError(`Couldn’t invite ${user.displayName ?? user.userId}. Check their account address and try again.`);
    } finally {
      setInviting(undefined);
    }
  }

  async function setMode(mode: NotificationMode | "default") {
    if (!onNotificationModeChange || savingMode) return;
    setSavingMode(true);
    setError(undefined);
    try {
      await onNotificationModeChange(mode);
    } catch {
      setError("The notification preference couldn’t be saved.");
    } finally {
      setSavingMode(false);
    }
  }

  async function unblockDirectParticipant() {
    const userId = blockedParticipantIds[0];
    if (!userId || !onSetUserBlocked || unblocking) return;
    setUnblocking(true);
    setError(undefined);
    try {
      await onSetUserBlocked(userId, false);
    } catch {
      setError(`${userId} couldn’t be unblocked. Your existing block remains in place.`);
    } finally {
      setUnblocking(false);
    }
  }

  return (
    <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !inviting && !leaving) onClose();
    }}>
      <div ref={dialogRef} className={`${styles.dialog} ${styles.detailsDialog}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.dialogHeader}>
          <span className={styles.dialogIcon}>{conversation.isEncrypted ? <LockKeyhole aria-hidden="true" /> : <Bell aria-hidden="true" />}</span>
          <div><h2 id={titleId}>{conversation.name}</h2><p>{conversation.participantSummary ?? "Conversation details"}</p></div>
          <button type="button" onClick={onClose} disabled={leaving} aria-label="Close"><X aria-hidden="true" /></button>
        </header>
        <div className={styles.dialogBody}>
          <section className={styles.detailsSection}>
            <h3><Users aria-hidden="true" /> {participantHeading}</h3>
            {completeSmallRoster ? (
              <ul
                className={styles.participantList}
                aria-label={`Participants in ${conversation.name}`}
              >
                {currentAccountIncluded ? (
                  <li>
                    <Avatar name="You" size="small" />
                    <span><strong>You</strong><small>Current account</small></span>
                  </li>
                ) : null}
                {participantNames.map((name, index) => (
                  (() => {
                    const participant = participantPresence.get(name);
                    // Display names need not be unique. Only bind actions to a mapped account.
                    const open = participant && participantNames.indexOf(name) === participantNames.lastIndexOf(name) ? moderation.open : undefined;
                    return (
                      <li key={`${index}:${name}`} tabIndex={open ? 0 : undefined}
                        aria-keyshortcuts={open ? "Shift+F10" : undefined}
                        onContextMenu={open ? (event) => open(event, participant!.userId, name) : undefined}
                        onKeyDown={open ? (event) => {
                          if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) open(event, participant!.userId, name);
                        } : undefined}>
                        <Avatar
                          name={name}
                          src={participant?.avatarUrl}
                          size="small"
                          presence={participant?.state === "unknown" ? undefined : participant?.state}
                        />
                        <span>
                          <strong>{name}</strong>
                          <small>{participant ? presenceText(participant.state, participant.statusMessage) : "Member"}</small>
                        </span>
                      </li>
                    );
                  })()
                ))}
              </ul>
            ) : (
              <div className={styles.detailSummary}>
                <Users aria-hidden="true" />
                <span>
                  <strong>
                    {conversation.participantSummary ??
                      (conversation.isReadOnly
                        ? "Archived participants unavailable"
                        : "Participants loading…")}
                  </strong>
                  <small>
                    {participantCount !== undefined && participantCount > 10
                      ? "Member names stay collapsed to keep large conversations fast."
                      : conversation.isReadOnly
                        ? "Member names aren’t expanded for archived conversations."
                        : "Delima is loading the member names for this conversation."}
                  </small>
                </span>
              </div>
            )}
          </section>

          <section className={styles.detailsSection}>
            <h3>Security</h3>
            <div className={styles.detailSummary}>
              <LockKeyhole aria-hidden="true" />
              <span><strong>{conversation.isEncrypted ? "End-to-end encrypted" : "Not end-to-end encrypted"}</strong><small>{conversation.isEncrypted ? "Messages and attachments are secured for room members." : "Avoid sharing sensitive information in this room."}</small></span>
            </div>
            {blockedParticipantIds.length ? (
              <div className={`${styles.detailSummary} ${styles.blockedDetailSummary}`}>
                <ShieldAlert aria-hidden="true" />
                <span>
                  <strong>{conversation.isBlockedDirect ? "You blocked this person" : `${blockedParticipantIds.length} blocked ${blockedParticipantIds.length === 1 ? "person" : "people"} in this conversation`}</strong>
                  <small>{conversation.isBlockedDirect ? "Their messages and activity are hidden, and sending is disabled." : "Typing and read receipts stay private, but they may still see messages you send here."}</small>
                  <small className={styles.blockedAccountIds}>{blockedParticipantIds.join(", ")}</small>
                </span>
                {conversation.isBlockedDirect && onSetUserBlocked ? (
                  <button
                    type="button"
                    disabled={unblocking}
                    onClick={() => void unblockDirectParticipant()}
                    aria-label={`Unblock ${blockedParticipantIds[0]}`}
                  >
                    {unblocking ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <UserX aria-hidden="true" />}
                    {unblocking ? "Unblocking…" : "Unblock"}
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>

          {onNotificationModeChange ? (
            <section className={styles.detailsSection}>
              <h3>Notifications</h3>
              <div className={styles.roomModeChoices} aria-label="Conversation notifications">
                {roomModes.map((mode) => (
                  <label key={mode.value}>
                    <input type="radio" name="room-notification-mode" checked={notificationMode === mode.value} disabled={savingMode} onChange={() => void setMode(mode.value)} />
                    <span><strong>{mode.label}</strong><small>{mode.detail}</small></span>
                    {notificationMode === mode.value ? <Check aria-hidden="true" /> : null}
                  </label>
                ))}
              </div>
            </section>
          ) : null}

          {onInviteUser ? (
            <section className={styles.detailsSection}>
              <h3><UserPlus aria-hidden="true" /> Invite someone</h3>
              <UserPicker label="Find a person" onSearchUsers={onSearchUsers} onSelect={(user) => void invite(user)} />
              {inviting ? <p className={styles.inlineProgress}><LoaderCircle className={styles.spin} aria-hidden="true" />Sending invitation…</p> : null}
              {savedInvite ? <p className={styles.inlineSuccess}><Check aria-hidden="true" />Invitation sent to {savedInvite}.</p> : null}
            </section>
          ) : null}
          {onReadRoomModeration && onModerateRoom ? <RoomModeration load={onReadRoomModeration} readMember={onReadRoomMemberModeration} submit={onModerateRoom} watch={onWatchRoomPower} /> : null}
          {moderation.menu}
          {error ? <p className={styles.dialogError} role="alert"><AlertCircle aria-hidden="true" />{error}</p> : null}
        </div>
        <footer className={styles.dialogFooter}>
          {onLeaveRoom && confirmingLeave ? <>
            <button type="button" className={styles.secondaryButton} onClick={() => setConfirmingLeave(false)} disabled={leaving}>Cancel</button>
            <button type="button" className={styles.primaryButton} onClick={() => void leaveRoom()} disabled={leaving}>{leaving ? "Leaving…" : "Confirm leave room"}</button>
          </> : <>
            {onLeaveRoom ? <button type="button" className={styles.secondaryButton} onClick={() => setConfirmingLeave(true)} disabled={Boolean(inviting)}>Leave room</button> : null}
            <button type="button" className={styles.primaryButton} onClick={onClose}>Done</button>
          </>}
        </footer>
      </div>
    </div>
  );
}

function presenceText(
  state: "available" | "away" | "dnd" | "offline" | "unknown",
  statusMessage?: string,
): string {
  if (statusMessage) return statusMessage;
  if (state === "available") return "Available";
  if (state === "away") return "Idle";
  if (state === "dnd") return "Do not disturb";
  if (state === "offline") return "Offline";
  return "Member";
}
