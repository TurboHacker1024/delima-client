"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "delima:preference:gif-click-to-play";
const listeners = new Set<() => void>();
let fallback: boolean | undefined;

export function gifClickToPlayEnabled(): boolean {
  try {
    return fallback ?? (typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "true");
  } catch {
    return fallback ?? false;
  }
}

export function setGifClickToPlay(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
    fallback = undefined;
  } catch {
    fallback = enabled;
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      fallback = undefined;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useGifClickToPlay(): boolean {
  return useSyncExternalStore(subscribe, gifClickToPlayEnabled, () => false);
}
