"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, LoaderCircle, LockKeyhole, MessageSquarePlus, X } from "lucide-react";
import { Avatar } from "./Avatar";
import { UserPicker } from "./UserPicker";
import { useModalFocus } from "./useModalFocus";
import type {
  CreateConversationViewRequest,
  UserDirectoryItemViewModel,
} from "./types";
import styles from "./DelimaApp.module.css";

interface NewConversationDialogProps {
  onClose(): void;
  onSearchUsers?(query: string): Promise<readonly UserDirectoryItemViewModel[]>;
  onCreate(request: CreateConversationViewRequest): Promise<string>;
  onJoinRoom?(address: string): Promise<string>;
  onCreated(conversationId: string): void;
}

export function NewConversationDialog({
  onClose,
  onSearchUsers,
  onCreate,
  onJoinRoom,
  onCreated,
}: NewConversationDialogProps) {
  const titleId = useId();
  const nameId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [selectedUsers, setSelectedUsers] = useState<UserDirectoryItemViewModel[]>([]);
  const [direct, setDirect] = useState(true);
  const [encrypted, setEncrypted] = useState(true);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [roomAlias, setRoomAlias] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();

  useModalFocus(dialogRef, submitting ? undefined : onClose);

  async function create() {
    if (!selectedUsers.length || submitting) return;
    setSubmitting(true);
    setError(undefined);
    try {
      const conversationId = await onCreate({
        name: direct ? undefined : name.trim() || undefined,
        topic: topic.trim() || undefined,
        inviteUserIds: selectedUsers.map((user) => user.userId),
        direct: direct && selectedUsers.length === 1,
        encrypted,
      });
      onCreated(conversationId);
    } catch {
      setError("The conversation couldn’t be created. Check the account addresses and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function join() {
    if (!onJoinRoom || !roomAlias.trim() || submitting) return;
    setSubmitting(true);
    setError(undefined);
    try {
      onCreated(await onJoinRoom(roomAlias));
    } catch {
      setError("The room couldn’t be joined. Check the address and whether you have permission to join.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !submitting) onClose();
    }}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.dialogHeader}>
          <span className={styles.dialogIcon}><MessageSquarePlus aria-hidden="true" /></span>
          <div><h2 id={titleId}>New conversation</h2><p>Find people on your Matrix network and start securely.</p></div>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close"><X aria-hidden="true" /></button>
        </header>

        <div className={styles.dialogBody}>
          {onJoinRoom ? (
            <form className={styles.dialogFields} onSubmit={(event) => { event.preventDefault(); void join(); }}>
              <label htmlFor={`${nameId}-room`}>Join a room</label>
              <input id={`${nameId}-room`} value={roomAlias} maxLength={255} placeholder="#room:example.org" onChange={(event) => setRoomAlias(event.currentTarget.value)} />
              <button type="submit" className={styles.secondaryButton} disabled={!roomAlias.trim() || submitting}>Join room</button>
            </form>
          ) : null}
          <UserPicker
            label="People"
            selectedUserIds={selectedUsers.map((user) => user.userId)}
            onSearchUsers={onSearchUsers}
            onSelect={(user) => {
              setSelectedUsers((current) => [...current, user]);
              if (selectedUsers.length >= 1) setDirect(false);
            }}
          />
          {selectedUsers.length ? (
            <div className={styles.selectedUsers} aria-label="Selected people">
              {selectedUsers.map((user) => (
                <span key={user.userId}>
                  <Avatar name={user.displayName ?? user.userId} src={user.avatarUrl} size="small" />
                  <span>{user.displayName ?? user.userId}</span>
                  <button type="button" onClick={() => setSelectedUsers((current) => current.filter((item) => item.userId !== user.userId))} aria-label={`Remove ${user.displayName ?? user.userId}`}><X aria-hidden="true" /></button>
                </span>
              ))}
            </div>
          ) : null}

          <fieldset className={styles.compactChoices}>
            <legend>Conversation type</legend>
            <label><input type="radio" name="conversation-kind" checked={direct} disabled={selectedUsers.length > 1} onChange={() => setDirect(true)} /><span><strong>Direct message</strong><small>For one person</small></span></label>
            <label><input type="radio" name="conversation-kind" checked={!direct} onChange={() => setDirect(false)} /><span><strong>Group</strong><small>Give the room a name</small></span></label>
          </fieldset>

          {!direct ? (
            <div className={styles.dialogFields}>
              <label htmlFor={nameId}>Group name <span>Optional</span></label>
              <input id={nameId} value={name} maxLength={120} placeholder="Project planning" onChange={(event) => setName(event.currentTarget.value)} />
              <label htmlFor={`${nameId}-topic`}>Topic <span>Optional</span></label>
              <input id={`${nameId}-topic`} value={topic} maxLength={240} placeholder="What this conversation is for" onChange={(event) => setTopic(event.currentTarget.value)} />
            </div>
          ) : null}

          <label className={styles.secureChoice}>
            <input type="checkbox" checked={encrypted} onChange={(event) => setEncrypted(event.currentTarget.checked)} />
            <LockKeyhole aria-hidden="true" />
            <span><strong>Secure conversation</strong><small>Encrypt new messages and attachments end to end.</small></span>
          </label>
          {error ? <p className={styles.dialogError} role="alert"><AlertCircle aria-hidden="true" />{error}</p> : null}
        </div>

        <footer className={styles.dialogFooter}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="button" className={styles.primaryButton} onClick={() => void create()} disabled={!selectedUsers.length || submitting}>
            {submitting ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />}
            {submitting ? "Creating…" : "Create conversation"}
          </button>
        </footer>
      </div>
    </div>
  );
}
