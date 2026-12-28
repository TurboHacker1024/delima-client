"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { GifPlaybackStore } from "./gif-playback";
import { useGifClickToPlay } from "./gif-preference";
import { observeImageVisibility } from "./image-preview-loading";
import styles from "./DelimaApp.module.css";

const AUTO_PLAY_MS = 30_000;
const MAX_STILL_DIMENSION = 1024;

/** Decode only one still, scaled to bound the canvas and cached as a blob URL. */
export async function makeGifStill(url: string, signal: AbortSignal): Promise<Blob | undefined> {
  if (signal.aborted) return undefined;
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new window.Image();
      const abort = () => { element.removeAttribute("src"); reject(new DOMException("Cancelled", "AbortError")); };
      signal.addEventListener("abort", abort, { once: true });
      const cleanup = () => signal.removeEventListener("abort", abort);
      element.onload = () => { cleanup(); resolve(element); };
      element.onerror = () => { cleanup(); reject(new Error("Could not decode GIF")); };
      element.src = url;
    });
    if (signal.aborted || !image.naturalWidth || !image.naturalHeight) return undefined;
    const scale = Math.min(1, MAX_STILL_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.removeAttribute("src");
    return await new Promise<Blob | undefined>((resolve) => canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png"));
  } catch {
    // A placeholder still permits manual playback if the browser cannot decode a frame.
    return undefined;
  }
}

export function GifImage({ url, stillUrl, name, roomId, messageId, store, autoPlay }: {
  url: string;
  stillUrl?: string;
  name: string;
  roomId: string;
  messageId: string;
  store: GifPlaybackStore;
  autoPlay?: boolean;
}) {
  const clickToPlay = useGifClickToPlay();
  const previousClickToPlay = useRef(clickToPlay);
  const element = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const visible = useRef(false);
  const [playing, setPlaying] = useState(() => store.isManual(roomId, messageId));
  const [failed, setFailed] = useState(false);
  const manual = useRef(store.isManual(roomId, messageId));

  useEffect(() => {
    if (clickToPlay && !previousClickToPlay.current) {
      manual.current = false;
      store.pauseManual(roomId, messageId);
      if (timer.current) clearTimeout(timer.current);
      timer.current = undefined;
      setPlaying(false);
    }
    previousClickToPlay.current = clickToPlay;
    if (clickToPlay && store.isPending(roomId, messageId)) store.markPlayed(roomId, messageId);
  }, [clickToPlay, store, roomId, messageId, autoPlay]);

  useEffect(() => {
    const target = element.current;
    if (!target || clickToPlay || !autoPlay || playing || !store.isPending(roomId, messageId)) return;
    let active = true;
    const maybeStart = () => {
      if (active && visible.current && document.visibilityState === "visible" && autoPlay && store.isPending(roomId, messageId)) {
        setPlaying(true);
      }
    };
    const onVisibilityChange = () => maybeStart();
    document.addEventListener("visibilitychange", onVisibilityChange);
    const stop = observeImageVisibility(target, (isVisible) => {
      visible.current = isVisible;
      maybeStart();
    });
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [store, roomId, messageId, autoPlay, playing, clickToPlay]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    if (!playing) return;
    return store.onRoomPause(roomId, () => {
      manual.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = undefined;
      setPlaying(false);
    });
  }, [playing, roomId, store]);

  function onAnimatedLoad() {
    if (!manual.current && document.visibilityState !== "visible") {
      setPlaying(false);
      return;
    }
    store.markPlayed(roomId, messageId, manual.current);
    if (timer.current) clearTimeout(timer.current);
    if (!manual.current) timer.current = setTimeout(() => { timer.current = undefined; setPlaying(false); }, AUTO_PLAY_MS);
  }

  function togglePlayback() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    setFailed(false);
    if (playing) {
      manual.current = false;
      store.pauseManual(roomId, messageId);
      store.markPlayed(roomId, messageId);
      setPlaying(false);
    } else {
      manual.current = true;
      store.markPlayed(roomId, messageId, true);
      setPlaying(true);
    }
  }

  return <button ref={element} type="button" className={`${styles.enlargeImage} ${styles.gifPlayback}`} onClick={togglePlayback} aria-label={playing ? `Pause ${name}` : `Play ${name}`} title={playing ? "Pause GIF" : "Play GIF"}>
    {playing ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img key="animated" src={url} alt={name} decoding="async" onLoad={onAnimatedLoad} onError={() => { manual.current = false; store.pauseManual(roomId, messageId); store.markPlayed(roomId, messageId); setPlaying(false); setFailed(true); }} draggable={false} />
    ) : stillUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img key="still" src={stillUrl} alt={name} decoding="async" draggable={false} />
    ) : <span className={styles.gifPlaceholder}>{name}</span>}
    <span className={`${styles.gifPlayIcon} ${playing ? styles.gifPauseIcon : ""}`} aria-hidden="true">{playing ? <Pause /> : <Play />}</span>
    {failed ? <span className={styles.srOnly} role="status">GIF could not be played. Click to try again.</span> : null}
  </button>;
}
