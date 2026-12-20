"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { loadGiphy, readGiphyKey, saveGiphyKey, searchGiphy, type GiphyGif } from "@/src/services/giphy";
import { useModalFocus } from "./useModalFocus";
import styles from "./DelimaApp.module.css";

export function GifPicker({ onSelect, onClose }: { onSelect(link: string): void; onClose(): void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | undefined>(undefined);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [key, setKey] = useState("");
  const [editingKey, setEditingKey] = useState(() => !readGiphyKey());
  const [results, setResults] = useState<GiphyGif[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useModalFocus(dialog, onClose);
  useEffect(() => () => pending.current?.abort(), []);

  async function search(term: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setLoading(true);
    try {
      const gifs = await searchGiphy(term, controller.signal);
      if (!controller.signal.aborted) setResults(gifs);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "GIF search failed.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return createPortal(
    <div className={styles.modalBackdrop} onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.dialogHeader}>
          <div><h2 id={titleId}>Find a GIF</h2><p>Powered By GIPHY</p></div>
          <button type="button" aria-label="Close GIF picker" onClick={onClose}><X aria-hidden="true" /></button>
        </header>
        <div className={styles.dialogBody}>
          {editingKey ? (
            <form className={styles.dialogFields} onSubmit={(event) => {
              event.preventDefault();
              try {
                saveGiphyKey(key.trim());
                setEditingKey(false);
                setKey("");
                setError("");
              } catch {
                setError("This browser couldn’t save the GIPHY key.");
              }
            }}>
              <label htmlFor={`${titleId}-key`}>GIPHY API key</label>
              <input id={`${titleId}-key`} type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.currentTarget.value)} />
              <a href="https://developers.giphy.com/dashboard/" target="_blank" rel="noreferrer">Get a GIPHY API key</a>
              <button type="submit" className={styles.primaryButton} disabled={!key.trim()}>Save key for this browser</button>
            </form>
          ) : (
            <>
              <form className={styles.emojiFilters} onSubmit={(event) => { event.preventDefault(); void search(query.trim()); }}>
                <input type="search" aria-label="Search GIPHY" placeholder="Search GIPHY" maxLength={80} data-modal-initial-focus value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
                <button type="submit" className={styles.primaryButton}>{query.trim() ? "Search" : "Show trending"}</button>
              </form>
              {loading ? <p role="status">Loading GIFs…</p> : null}
              {results?.length === 0 && !loading ? <p>No GIFs found.</p> : null}
              {results?.length ? <div className={styles.gifResults}>
                {results.map(({ id, title, image, page }) => (
                  <button key={id} type="button" onClick={() => onSelect(page)} aria-label={title}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div> : null}
              <button type="button" className={styles.secondaryButton} onClick={() => setEditingKey(true)}>Change API key</button>
            </>
          )}
          {error ? <p role="alert">{error}</p> : null}
        </div>
      </div>
    </div>,
    document.querySelector(`.${styles.delimaRoot}`) ?? document.body,
  );
}

export function GiphyMessage({ id, link }: { id: string; link: string }) {
  const [gif, setGif] = useState<GiphyGif>();
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);

  async function show() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError(false);
    try {
      setGif(await loadGiphy(id, controller.signal));
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      pending.current = undefined;
    }
  }

  return <div className={styles.giphyMessage}>
    {gif ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={gif.image} alt={gif.title} referrerPolicy="no-referrer" />
    ) : <button type="button" className={styles.secondaryButton} onClick={() => void show()}>Load GIF preview</button>}
    <a href={link} target="_blank" rel="noreferrer">Open on GIPHY</a>
    {error ? <small role="status">Preview unavailable. You can open the GIF on GIPHY.</small> : null}
  </div>;
}
