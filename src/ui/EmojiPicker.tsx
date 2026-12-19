"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { CompactEmoji } from "emojibase";
import { useModalFocus } from "./useModalFocus";
import styles from "./DelimaApp.module.css";

const groupNames = ["Smileys", "People", "Components", "Animals & nature", "Food & drink",
  "Travel", "Activities", "Objects", "Symbols", "Flags"];
const pageSize = 72;

export function EmojiPicker({ title, onSelect, onClose }: {
  title: string;
  onSelect(emoji: string): void;
  onClose(): void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [emoji, setEmoji] = useState<CompactEmoji[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [limit, setLimit] = useState(pageSize);
  useModalFocus(dialogRef, onClose);

  useEffect(() => {
    let cancelled = false;
    void import("emojibase-data/en/compact.json").then(({ default: entries }) => {
      if (!cancelled) setEmoji(entries.filter((entry) => entry.group !== undefined).sort(
        (left, right) => (left.order ?? 0) - (right.order ?? 0),
      ));
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const search = query.trim().toLowerCase();
  const results = emoji?.flatMap((entry) => {
    if (group !== "all" && entry.group !== Number(group)) return [];
    if (!search) return [entry];
    return [entry, ...(entry.skins ?? [])].filter(
      (variant) => variant.label.toLowerCase().includes(search) ||
        variant.tags?.some((tag) => tag.toLowerCase().includes(search)) ||
        variant.unicode === search,
    );
  });

  return createPortal(
    <div className={styles.modalBackdrop} onMouseDown={(event) => {
      if (event.currentTarget === event.target) onClose();
    }}>
      <div ref={dialogRef} className={`${styles.dialog} ${styles.emojiDialog}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.dialogHeader}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" aria-label="Close emoji picker" onClick={onClose}><X aria-hidden="true" /></button>
        </header>
        <div className={styles.dialogBody}>
          <div className={styles.emojiFilters}>
            <input type="search" aria-label="Search emoji" placeholder="Search emoji" value={query} data-modal-initial-focus onChange={(event) => {
              setQuery(event.currentTarget.value);
              setLimit(pageSize);
            }} />
            <select aria-label="Emoji category" value={group} onChange={(event) => {
              setGroup(event.currentTarget.value);
              setLimit(pageSize);
            }}>
              <option value="all">All categories</option>
              {groupNames.map((name, index) => <option key={name} value={index}>{name}</option>)}
            </select>
          </div>
          {failed ? <p role="alert">Emoji couldn’t be loaded. Close the picker and try again.</p>
            : !results ? <p role="status">Loading emoji…</p>
            : results.length === 0 ? <p role="status">No emoji found.</p>
            : <div className={styles.emojiGrid}>
              {results.slice(0, limit).map((entry) => (
                <button type="button" key={entry.hexcode} title={entry.label} aria-label={entry.label} onClick={() => onSelect(entry.unicode)}>
                  {entry.unicode}
                </button>
              ))}
            </div>}
          {results && results.length > limit ? <button type="button" className={styles.secondaryButton} onClick={() => setLimit(limit + pageSize)}>Show more emoji</button> : null}
        </div>
      </div>
    </div>,
    document.querySelector(`.${styles.delimaRoot}`) ?? document.body,
  );
}
