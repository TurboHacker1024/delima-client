"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Mic, MicOff, MonitorUp, Phone, PhoneOff, X } from "lucide-react";
import type { CallCommand, CallFeedView, CallView } from "@/src/domain/call";
import styles from "./DelimaApp.module.css";

export function CallPanel({ call, control }: { call: CallView; control(command: CallCommand): Promise<void> }) {
  const [busy, setBusy] = useState<CallCommand>();
  const [error, setError] = useState("");

  async function run(command: CallCommand) {
    if (busy && command !== "hangup") return;
    setBusy(command);
    setError("");
    try {
      await control(command);
    } catch {
      setError(command === "screen"
        ? "Screen sharing couldn’t start. Choose a screen or tab and allow capture."
        : "That call action didn’t complete. Check your device permissions.");
    } finally {
      setBusy(undefined);
    }
  }

  const label = call.phase === "ringing" ? `Incoming ${call.video ? "video" : "voice"} call`
    : call.phase === "connecting" ? "Connecting call…" : call.phase === "failed" ? "Call failed" : "Call connected";
  return (
    <section className={styles.callPanel} aria-label="Current call">
      <header><strong>{call.name}</strong><span role="status">{label}</span></header>
      {call.feeds.length ? <div className={styles.callFeeds}>
        {call.feeds.map((feed) => <CallMedia key={feed.stream.id} feed={feed} />)}
      </div> : null}
      {call.sharing && call.capture?.height ? <small>Sharing at {call.capture.height}p
        {call.capture.frameRate ? ` · ${Math.round(call.capture.frameRate)} fps capture` : ""}
      </small> : null}
      {call.error || error ? <p role="alert">{call.error || error}</p> : null}
      <div className={styles.callActions}>
        {call.phase === "ringing" ? <>
          <button type="button" className={styles.primaryButton} disabled={Boolean(busy)} onClick={() => void run("answer")}><Phone aria-hidden="true" />Answer</button>
          <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void run("decline")}><PhoneOff aria-hidden="true" />Decline</button>
        </> : <>
          {call.phase === "connected" ? <>
            <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void run("microphone")}>
              {call.muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}{call.muted ? "Unmute" : "Mute"}
            </button>
            <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void run("camera")}>
              {call.cameraOff ? <CameraOff aria-hidden="true" /> : <Camera aria-hidden="true" />}{call.cameraOff ? "Camera on" : "Camera off"}
            </button>
            {typeof navigator.mediaDevices?.getDisplayMedia === "function" ? <button type="button" className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void run("screen")}>
              <MonitorUp aria-hidden="true" />{call.sharing ? "Stop sharing" : "Share screen"}
            </button> : null}
          </> : null}
          <button type="button" className={styles.secondaryButton} onClick={() => void run("hangup")}>
            {call.phase === "failed" ? <X aria-hidden="true" /> : <PhoneOff aria-hidden="true" />}{call.phase === "failed" ? "Dismiss" : "Hang up"}
          </button>
        </>}
      </div>
    </section>
  );
}

function CallMedia({ feed }: { feed: CallFeedView }) {
  const media = useRef<HTMLMediaElement | null>(null);
  const hasVideo = feed.stream.getVideoTracks().length > 0;
  const [playBlocked, setPlayBlocked] = useState(false);
  useEffect(() => {
    const element = media.current;
    if (!element) return;
    element.srcObject = feed.stream;
    void element.play().catch(() => { if (media.current === element) setPlayBlocked(true); });
    return () => { element.srcObject = null; };
  }, [feed.stream, hasVideo]);
  if (!hasVideo && feed.local) return null;
  return <div className={styles.callFeed} aria-label={feed.label + (feed.screen ? " screen share" : "")}>
    {hasVideo ? (
      <video ref={(element) => { media.current = element; }} autoPlay playsInline muted={feed.local} />
    ) : <audio ref={(element) => { media.current = element; }} autoPlay />}
    {playBlocked ? <button type="button" className={styles.secondaryButton} onClick={() => {
      void media.current?.play().then(() => setPlayBlocked(false)).catch(() => undefined);
    }}>Play {hasVideo ? "video" : "audio"}</button> : null}
  </div>;
}
