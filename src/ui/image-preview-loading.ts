"use client";

type LoadImage = () => Promise<unknown>;
const maxConcurrentImages = 3;
const pending = new Set<LoadImage>();
let active = 0;

function startQueuedImages() {
  for (const load of pending) {
    if (active >= maxConcurrentImages) break;
    pending.delete(load);
    active++;
    void Promise.resolve().then(load).finally(() => {
      active--;
      startQueuedImages();
    });
  }
}

export function queueImagePreview(load: LoadImage) {
  pending.add(load);
  startQueuedImages();
  return () => { pending.delete(load); };
}

const visibilityCallbacks = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

/** Share one observer for image loading and GIF playback. */
export function observeImageVisibility(element: Element, onChange: (visible: boolean) => void) {
  if (typeof IntersectionObserver === "undefined") {
    let watching = true;
    queueMicrotask(() => { if (watching) onChange(true); });
    return () => { watching = false; };
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
  });
  visibilityCallbacks.set(element, onChange);
  observer.observe(element);
  let watching = true;
  return () => {
    if (!watching) return;
    watching = false;
    observer?.unobserve(element);
    visibilityCallbacks.delete(element);
    if (!visibilityCallbacks.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

export function whenImageVisible(element: Element, load: () => void) {
  let stop = () => {};
  stop = observeImageVisibility(element, (visible) => {
    if (!visible) return;
    stop();
    load();
  });
  return () => stop();
}
