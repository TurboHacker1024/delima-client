"use client";

import { createContext, useContext, useId, useState } from "react";
import styles from "./DelimaApp.module.css";

export const GiphySettingsContext = createContext<{
  key: string;
  setKey(key: string): void;
  openApiSettings(): void;
} | null>(null);

export function GiphySettings() {
  const giphy = useContext(GiphySettingsContext);
  const inputId = useId();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(false);
  if (!giphy) return null;

  return (
    <form className={styles.apiKeyForm} onSubmit={(event) => {
      event.preventDefault();
      const value = draft.trim();
      if (!/^[a-zA-Z0-9_-]{1,256}$/u.test(value)) {
        setError(true);
        return;
      }
      giphy.setKey(value);
      setDraft("");
      setError(false);
    }}>
      <h3>GIPHY</h3>
      <p>Use your own key to browse and search GIFs. Delima sends it directly to GIPHY and clears it when you sign out, reload, or close the app.</p>
      <a href="https://developers.giphy.com/dashboard/" target="_blank" rel="noopener noreferrer">Get a GIPHY API key</a>
      <div className={styles.dialogFields}>
        <label htmlFor={inputId}>{giphy.key ? "New GIPHY API key" : "GIPHY API key"}</label>
        <input
          id={inputId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={256}
          value={draft}
          aria-invalid={error || undefined}
          onChange={(event) => { setDraft(event.currentTarget.value); setError(false); }}
        />
      </div>
      {error ? <p className={styles.settingError} role="alert">Paste just the API key from your GIPHY dashboard.</p> : null}
      <div className={styles.settingsActions}>
        <button type="submit" className={styles.primaryButton} disabled={!draft.trim()}>Use key</button>
        {giphy.key ? (
          <button type="button" className={styles.secondaryButton} onClick={() => {
            giphy.setKey("");
            setDraft("");
            setError(false);
          }}>Remove key</button>
        ) : null}
      </div>
      <p role="status">{giphy.key ? "Key set for this session." : "No key set."}</p>
    </form>
  );
}
