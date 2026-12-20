"use client";

import { KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, File, Image as ImageIcon, LoaderCircle, Paperclip, Reply, Send, Smile, WifiOff, X } from "lucide-react";
import { formatFileSize, isSafeInlineImage, validateAttachment } from "@/src/domain/media";
import type { ConnectionState, ConversationViewModel, DelimaActions, MessageViewModel } from "./types";
import { Avatar } from "./Avatar";
import { useMentions } from "./useMentions";
import { EmojiPicker } from "./EmojiPicker";
import styles from "./DelimaApp.module.css";

interface ComposerProps {
  conversation: ConversationViewModel;
  currentUserId: string;
  blockedUserIds?: readonly string[];
  onLoadMentionCandidates?: DelimaActions["onLoadMentionCandidates"];
  connectionState: ConnectionState;
  isSecondaryTab?: boolean;
  replyTo?: MessageViewModel;
  onCancelReply?(): void;
  onDraftChange(value: string): void;
  onTypingChange?(isTyping: boolean): void;
  onSend(body: string, replyToMessageId?: string): void | Promise<void>;
  onSendAttachment?(
    file: File,
    caption: string,
    options: { signal: AbortSignal; onProgress(loaded: number, total: number): void },
  ): Promise<void>;
}

export function Composer({
  conversation,
  currentUserId,
  blockedUserIds,
  onLoadMentionCandidates,
  connectionState,
  isSecondaryTab,
  replyTo,
  onCancelReply,
  onDraftChange,
  onTypingChange,
  onSend,
  onSendAttachment,
}: ComposerProps) {
  const listId = useId();
  const mentions = useMentions(conversation, currentUserId, blockedUserIds, onLoadMentionCandidates);
  const showingMentions = mentions.options.length > 0;
  const hintId = useId();
  const errorId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const sendLock = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | undefined>(undefined);
  const typingChangeRef = useRef(onTypingChange);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [selectedFile, setSelectedFile] = useState<File>();
  const [uploadProgress, setUploadProgress] = useState<number>();
  const [emojiOpen, setEmojiOpen] = useState(false);
  const nextCaret = useRef<number | undefined>(undefined);
  const draft = conversation.draft ?? "";
  const latestDraftRef = useRef(draft);

  useLayoutEffect(() => {
    latestDraftRef.current = draft;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 152)}px`;
    if (nextCaret.current !== undefined) {
      textarea.setSelectionRange(nextCaret.current, nextCaret.current);
      nextCaret.current = undefined;
    }
  }, [draft]);

  useEffect(() => {
    typingChangeRef.current = onTypingChange;
  }, [onTypingChange]);

  useEffect(() => () => {
    uploadAbortRef.current?.abort();
    typingChangeRef.current?.(false);
  }, []);

  const previewUrl = useMemo(
    () => selectedFile && isSafeInlineImage(selectedFile.type) ? URL.createObjectURL(selectedFile) : undefined,
    [selectedFile],
  );
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function updateDraft(value: string) {
    setError(undefined);
    onDraftChange(value);
    onTypingChange?.(value.trim().length > 0);
  }

  function insertMention(userId: string) {
    const { token } = mentions;
    if (!token) return;
    const suffix = draft.slice(token.end);
    const spacer = !suffix || !/^[\s.,!?;:)}\]]/u.test(suffix) ? " " : "";
    const prefix = draft.slice(0, token.start) + userId + spacer;
    nextCaret.current = prefix.length + (suffix.startsWith(" ") ? 1 : 0);
    mentions.close();
    updateDraft(prefix + suffix);
    textareaRef.current?.focus();
  }

  function insertEmoji(emoji: string) {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? draft.length;
    const end = textarea?.selectionEnd ?? start;
    const value = draft.slice(0, start) + emoji + draft.slice(end);
    if (value !== draft) nextCaret.current = start + emoji.length;
    updateDraft(value);
    setEmojiOpen(false);
  }

  function openFilePicker(accept: string) {
    if (!fileInputRef.current) return;
    fileInputRef.current.accept = accept;
    fileInputRef.current.click();
  }

  async function send() {
    const body = draft.trim();
    const draftAtSend = draft;
    if ((!body && !selectedFile) || sendLock.current) return;
    mentions.close();
    sendLock.current = true;
    setSending(true);
    setError(undefined);
    try {
      if (selectedFile && onSendAttachment) {
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        setUploadProgress(0);
        await onSendAttachment(selectedFile, body, {
          signal: controller.signal,
          onProgress: (loaded, total) => setUploadProgress(total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : undefined),
        });
        setSelectedFile(undefined);
        setUploadProgress(undefined);
      } else {
        await onSend(body, replyTo?.id);
      }
      if (latestDraftRef.current === draftAtSend) onDraftChange("");
      onTypingChange?.(false);
      onCancelReply?.();
    } catch {
      if (!uploadAbortRef.current?.signal.aborted) {
        setError(selectedFile ? "The attachment wasn’t sent. It is still selected so you can try again." : "Your message wasn’t queued. Check your connection and try again.");
      }
    } finally {
      uploadAbortRef.current = undefined;
      sendLock.current = false;
      setSending(false);
      if (document.activeElement === textareaRef.current || document.activeElement === sendButtonRef.current) {
        textareaRef.current?.focus();
      }
    }
  }

  function chooseFile(file: File | undefined) {
    if (!file) return;
    const validation = validateAttachment(file);
    if (!validation.ok) {
      setError(validation.message);
      setSelectedFile(undefined);
      return;
    }
    setError(undefined);
    onCancelReply?.();
    setSelectedFile(file);
    setUploadProgress(undefined);
  }

  function removeFile() {
    if (sending) uploadAbortRef.current?.abort();
    setSelectedFile(undefined);
    setUploadProgress(undefined);
    setError(undefined);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (showingMentions && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        mentions.move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insertMention(mentions.options[mentions.index].userId);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        mentions.close();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  const isOffline = connectionState === "offline" || connectionState === "sync-error";
  const isDisabled = Boolean(isSecondaryTab);

  return (
    <div className={styles.composerWrap}>
      {replyTo ? (
        <div className={styles.composerReply}>
          <Reply aria-hidden="true" />
          <span><strong>Replying to {replyTo.senderName}</strong><small>{replyTo.body || replyTo.attachment?.name || "Message"}</small></span>
          <button type="button" onClick={onCancelReply} aria-label="Cancel reply" title="Cancel reply"><X aria-hidden="true" /></button>
        </div>
      ) : null}
      {isOffline ? (
        <div className={styles.composerNotice} id={hintId} role="status">
          <WifiOff aria-hidden="true" />
          <span>You’re offline. Keep writing; sends may need a retry after reconnecting.</span>
        </div>
      ) : null}
      {isSecondaryTab ? (
        <div className={styles.composerNotice} id={hintId} role="status">
          <WifiOff aria-hidden="true" />
          <span>Sending is available in the Delima tab that is syncing this account.</span>
        </div>
      ) : null}
      {error ? (
        <div className={styles.composerError} id={errorId} role="alert">
          <AlertCircle aria-hidden="true" />
          {error}
        </div>
      ) : null}
      {selectedFile ? (
        <div className={styles.composerAttachment}>
          {previewUrl ? (
            // This URL represents only the locally selected file and is revoked on removal.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="" />
          ) : (
            <span className={styles.composerFileIcon}>{isSafeInlineImage(selectedFile.type) ? <ImageIcon aria-hidden="true" /> : <File aria-hidden="true" />}</span>
          )}
          <span><strong>{selectedFile.name}</strong><small>{formatFileSize(selectedFile.size)}{sending ? ` · ${uploadProgress === undefined ? "Encrypting…" : `Uploading ${uploadProgress}%`}` : ""}</small></span>
          {sending && uploadProgress !== undefined ? <progress max={100} value={uploadProgress} aria-label={`Upload ${uploadProgress}% complete`} /> : null}
          <button type="button" onClick={removeFile} aria-label={sending ? "Cancel attachment upload" : "Remove attachment"} title={sending ? "Cancel upload" : "Remove attachment"}><X aria-hidden="true" /></button>
        </div>
      ) : null}
      <div className={styles.composerBox}>
        {showingMentions ? (
          <div role="listbox" id={listId} aria-label="Mention someone" className={styles.mentionList}>
            {mentions.options.map(({ userId, displayName, avatarUrl }, index) => (
              <button type="button" key={userId} id={`${listId}-${index}`} role="option" tabIndex={-1}
                aria-selected={index === mentions.index}
                ref={(element) => {
                  if (index === mentions.index) element?.scrollIntoView?.({ block: "nearest" });
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertMention(userId)}>
                <Avatar name={displayName || userId} src={avatarUrl} size="small" />
                <span><strong>{displayName || userId}</strong><small>{userId}</small></span>
              </button>
            ))}
          </div>
        ) : null}
        {onSendAttachment ? (
          <>
            <input
              ref={fileInputRef}
              className={styles.srOnly}
              type="file"
              tabIndex={-1}
              onChange={(event) => {
                chooseFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              className={styles.composerAction}
              disabled={sending || isDisabled}
              aria-label="Attach a file"
              title="Attach a file"
              onClick={() => openFilePicker("")}
            >
              <Paperclip aria-hidden="true" />
            </button>
            <button type="button" className={`${styles.composerAction} ${styles.gifButton}`} disabled={sending || isDisabled}
              aria-label="Attach an animated GIF" title="Attach an animated GIF" onClick={() => openFilePicker("image/gif,.gif")}>
              GIF
            </button>
          </>
        ) : null}
        <label className={styles.srOnly} htmlFor={`composer-${conversation.id}`}>Message {conversation.name}</label>
        <textarea
          ref={textareaRef}
          data-delima-composer
          id={`composer-${conversation.id}`}
          rows={1}
          value={draft}
          placeholder={selectedFile ? "Add a caption (optional)" : `Message ${conversation.name}`}
          aria-describedby={error ? errorId : isOffline || isSecondaryTab ? hintId : undefined}
          disabled={isDisabled}
          aria-autocomplete="list"
          aria-controls={showingMentions ? listId : undefined}
          aria-activedescendant={showingMentions ? `${listId}-${mentions.index}` : undefined}
          onChange={(event) => {
            mentions.update(event.currentTarget);
            updateDraft(event.currentTarget.value);
          }}
          onClick={(event) => mentions.update(event.currentTarget)}
          onKeyUp={(event) => {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) mentions.update(event.currentTarget);
          }}
          onKeyDown={handleKeyDown}
          onPaste={(event) => {
            const [file] = Array.from(event.clipboardData.files);
            if (file?.type === "image/gif" && onSendAttachment && !sending && !isDisabled) {
              event.preventDefault();
              chooseFile(file);
            }
          }}
          onFocus={() => onTypingChange?.(draft.trim().length > 0)}
          onBlur={() => { mentions.close(); onTypingChange?.(false); }}
        />
        <button type="button" className={styles.composerAction} disabled={sending || isDisabled}
          aria-label="Insert emoji" aria-haspopup="dialog" title="Insert emoji" onClick={() => setEmojiOpen(true)}>
          <Smile aria-hidden="true" />
        </button>
        <button
          ref={sendButtonRef}
          type="button"
          className={styles.sendButton}
          disabled={isDisabled || (!draft.trim() && !selectedFile) || sending}
          aria-label={selectedFile ? "Send attachment" : "Send message"}
          title={selectedFile ? "Send attachment" : "Send message (Enter)"}
          onClick={() => void send()}
        >
          {sending ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <Send aria-hidden="true" />}
        </button>
      </div>
      <span className={styles.composerHint}>@ to mention · Enter to send · Shift+Enter for a new line</span>
      {emojiOpen && !isDisabled ? <EmojiPicker title="Insert emoji" onSelect={insertEmoji} onClose={() => setEmojiOpen(false)} /> : null}
    </div>
  );
}
