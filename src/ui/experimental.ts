"use client";

import { useSyncExternalStore } from "react";

export type ExperimentalFeature = "calls" | "gifs";
const key = (feature: ExperimentalFeature) => `delima:experimental:${feature}`;
const listeners = new Set<() => void>();

export function experimentalEnabled(feature: ExperimentalFeature): boolean {
  try { return typeof localStorage !== "undefined" && localStorage.getItem(key(feature)) === "true"; }
  catch { return false; }
}

export function setExperimental(feature: ExperimentalFeature, enabled: boolean): void {
  try { localStorage.setItem(key(feature), String(enabled)); } catch { /* Storage may be unavailable. */ }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined") window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); if (typeof window !== "undefined") window.removeEventListener("storage", listener); };
}
export function useExperimental(feature: ExperimentalFeature): boolean {
  return useSyncExternalStore(subscribe, () => experimentalEnabled(feature), () => false);
}
