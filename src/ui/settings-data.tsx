"use client";

import { useEffect, useState } from "react";
import styles from "./DelimaApp.module.css";

export function useSettingsData<T>(load: () => Promise<T>, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    { load: typeof load; attempt: number } & ({ data: T } | { failed: true })
  >();
  const current = result?.load === load && result.attempt === attempt ? result : undefined;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const data = await load();
        if (active) setResult({ load, attempt, data });
      } catch {
        if (active) setResult({ load, attempt, failed: true });
      }
    });
    return () => { active = false; };
  }, [load, attempt, enabled]);

  return {
    data: current && "data" in current ? current.data : undefined,
    loading: enabled && !current,
    failed: Boolean(current && "failed" in current),
    retry: () => setAttempt((previous) => previous + 1),
    setData: (data: T) => setResult((previous) =>
      previous?.load === load && previous.attempt === attempt ? { load, attempt, data } : previous),
  };
}

export function SettingsDataStatus({ state, label }: {
  state: { loading: boolean; failed: boolean; retry(): void };
  label: string;
}) {
  if (state.loading) return <p className={styles.settingLoadStatus} role="status">Loading {label}…</p>;
  if (!state.failed) return null;
  return <div className={styles.settingsActions}>
    <p className={styles.settingError} role="alert">Couldn’t load {label}.</p>
    <button type="button" className={styles.secondaryButton} onClick={state.retry}>Retry {label}</button>
  </div>;
}
