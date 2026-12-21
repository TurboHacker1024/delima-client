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

const visibleCallbacks = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

export function whenImageVisible(element: Element, load: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    let watching = true;
    queueMicrotask(() => { if (watching) load(); });
    return () => { watching = false; };
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleCallbacks.get(entry.target)?.();
    }
  });
  function stop() {
    observer?.unobserve(element);
    visibleCallbacks.delete(element);
    if (!visibleCallbacks.size) {
      observer?.disconnect();
      observer = undefined;
    }
  }
  visibleCallbacks.set(element, () => {
    stop();
    load();
  });
  observer.observe(element);
  return stop;
}
