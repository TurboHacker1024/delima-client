"use client";

import { type RefObject, useRef, useState } from "react";
import { AlertCircle, LoaderCircle, LockKeyhole, X } from "lucide-react";
import type { EncryptionTrustState, RecoveryMethod } from "@/src/domain/encryption-trust";
import { useModalFocus } from "./useModalFocus";
import styles from "./DelimaApp.module.css";

interface RecoveryDialogProps {
  trust: EncryptionTrustState;
  onRecover(kind: RecoveryMethod, secret: string): Promise<void>;
  onClose(): void;
  finishBackup?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

export function RecoveryDialog({ trust, onRecover, onClose, finishBackup, returnFocusRef }: RecoveryDialogProps) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const methods = trust.assessment.recoveryMethods ?? [];
  const [useKey, setUseKey] = useState(false);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const password = methods.includes("passphrase") && !useKey;
  const issue = trust.issue?.operation === "recover-history" ? trust.issue : undefined;
  useModalFocus(dialogRef, () => { if (!busy) onClose(); }, returnFocusRef);

  async function submit() {
    if (busy || !secret.trim()) return;
    setBusy(true);
    setFailed(false);
    setSecret("");
    try {
      await onRecover(password ? "passphrase" : "recovery-key", secret);
      onClose();
    } catch {
      setBusy(false);
      setFailed(true);
      requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>("[data-modal-initial-focus]")?.focus());
    }
  }

  const field = {
    id: "delima-recovery-secret",
    "data-modal-initial-focus": true,
    autoComplete: "off",
    disabled: busy,
    value: secret,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setSecret(event.currentTarget.value);
      setFailed(false);
    },
  };

  return (
    <div className={styles.modalBackdrop} role="presentation">
      <form ref={dialogRef} className={`${styles.dialog} ${styles.unlockDialog}`}
        role="dialog" aria-modal="true" aria-labelledby="recover-title" aria-describedby="recover-description"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <header className={styles.dialogHeader}>
          <span className={styles.dialogIcon}><LockKeyhole aria-hidden="true" /></span>
          <div>
            <h2 id="recover-title">{finishBackup ? "Finish key backup" : "Decrypt your chats"}</h2>
            <p id="recover-description">{finishBackup
              ? "Unlock recovery to start backing up messages."
              : "Unlock older messages on this device. They’ll decrypt as you browse."}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close"><X aria-hidden="true" /></button>
        </header>
        <div className={styles.dialogBody}>
          <div className={styles.dialogFields}>
            <label htmlFor={field.id}>{password ? "Decryption password" : "Recovery key"}</label>
            {password ? (
              <input {...field} type="password" placeholder="Enter your decryption password" autoFocus />
            ) : (
              <textarea {...field} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus placeholder="Paste your recovery key" />
            )}
          </div>
          <p className={styles.credentialHelp}>{password
            ? "Use the passphrase you set up for encrypted chats. It may differ from your sign-in password."
            : "Use the recovery key you saved when you set up encrypted chats."}</p>
          {failed ? (
            <p className={styles.recoveryError} role="alert">
              <AlertCircle aria-hidden="true" />
              {issue && issue.code !== "credential-rejected" ? issue.message
                : password ? "Check your decryption password and try again." : "Check your recovery key and try again."}
            </p>
          ) : null}
          {methods.includes("passphrase") && methods.includes("recovery-key") ? (
            <button type="button" className={styles.alternateMethod} disabled={busy}
              onClick={() => { setSecret(""); setFailed(false); setUseKey(password); }}>
              {password ? "Use a recovery key instead" : "Use a decryption password instead"}
            </button>
          ) : null}
        </div>
        <footer className={styles.dialogFooter}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className={styles.primaryButton} disabled={busy || !secret.trim()}>
            {busy ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : null}
            {busy ? "Unlocking…" : finishBackup ? "Finish key backup" : "Decrypt chats"}
          </button>
        </footer>
      </form>
    </div>
  );
}
