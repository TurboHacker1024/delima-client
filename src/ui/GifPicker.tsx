"use client";

import { useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { loadGiphy, searchGiphy, type GiphyGif } from "@/src/services/giphy";
import { GiphySettingsContext } from "./GiphySettings";
import { useModalFocus } from "./useModalFocus";
import styles from "./DelimaApp.module.css";

export function GifPicker({ onSelect, onClose }: { onSelect(link: string): void; onClose(): void }) {
  const settings = useContext(GiphySettingsContext);
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ term: string; attempt: number; gifs?: GiphyGif[]; error?: string }>();
  const key = settings?.key;
  const term = query.trim();
  const current = result?.term === term && result.attempt === attempt ? result : undefined;
  useModalFocus(dialog, onClose);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchGiphy(term, controller.signal, key).then(
        (gifs) => {
          if (!controller.signal.aborted) setResult({ term, attempt, gifs });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setResult({ term, attempt, error: error instanceof Error ? error.message : "GIF search failed." });
        },
      );
    }, term ? 450 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, term, attempt]);

  return createPortal(
    <div className={styles.modalBackdrop} onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={`${styles.dialogHeader} ${styles.gifPickerHeader}`}>
          <div><h2 id={titleId}>Find a GIF</h2><p>Powered By GIPHY</p></div>
          <button type="button" aria-label="Close GIF picker" onClick={onClose}><X aria-hidden="true" /></button>
        </header>
        <div className={styles.dialogBody}>
          {key ? (
            <>
              <div className={styles.emojiFilters}>
                <input type="search" aria-label="Search GIPHY" placeholder="Search GIPHY" maxLength={80} data-modal-initial-focus value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
              </div>
              {!current ? <p role="status">Loading GIFs…</p> : null}
              {current?.gifs?.length === 0 ? <p role="status">No GIFs found.</p> : null}
              {current?.gifs?.length ? <div className={styles.gifResults} aria-label={term ? "GIF search results" : "Popular GIFs"}>
                {current.gifs.map(({ id, title, image, page }) => (
                  <button key={id} type="button" onClick={() => onSelect(page)} aria-label={title}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div> : null}
              {current?.error ? <>
                <p role="alert">{current.error}</p>
                <button type="button" className={styles.secondaryButton} onClick={() => setAttempt(attempt + 1)}>Try again</button>
              </> : null}
            </>
          ) : <p role="status">Add your own GIPHY API key to search for GIFs.</p>}
          {settings && (!key || current?.error) ? (
            <button type="button" className={styles.secondaryButton} onClick={settings.openApiSettings}>Open API settings</button>
          ) : null}
        </div>
      </div>
    </div>,
    document.querySelector(`.${styles.delimaRoot}`) ?? document.body,
  );
}

export function GiphyMessage({ id, link }: { id: string; link: string }) {
  const key = useContext(GiphySettingsContext)?.key;
  const [gif, setGif] = useState<GiphyGif>();
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);

  async function show() {
    if (!key || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError(false);
    try {
      setGif(await loadGiphy(id, controller.signal, key));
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
    ) : key ? <button type="button" className={styles.secondaryButton} onClick={() => void show()}>Load GIF preview</button> : null}
    <a href={link} target="_blank" rel="noreferrer">Open on GIPHY</a>
    {error ? <small role="status">Preview unavailable. You can open the GIF on GIPHY.</small> : null}
  </div>;
}
