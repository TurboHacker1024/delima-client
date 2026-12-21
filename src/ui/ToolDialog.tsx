"use client";

import { useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useModalFocus } from "./useModalFocus";
import styles from "./DelimaApp.module.css";

export function ToolDialog({ title, icon, close, children }: { title: string; icon?: ReactNode; close(): void; children: ReactNode }) {
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  useModalFocus(dialog, close);
  return <div className={styles.modalBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className={`${styles.dialog} ${styles.workspaceDialog}`} ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id}>
      <header className={styles.dialogHeader}><span className={icon ? styles.dialogIcon : undefined} aria-hidden="true">{icon}</span><h2 id={id}>{title}</h2>
        <button type="button" onClick={close} aria-label="Close"><X aria-hidden="true" /></button>
      </header>
      <div className={styles.dialogBody}>{children}</div>
    </div>
  </div>;
}
