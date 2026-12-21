"use client";

import { memo, useState } from "react";
import { initials } from "./format";
import styles from "./DelimaApp.module.css";

interface AvatarProps {
  name: string;
  src?: string;
  size?: "small" | "medium" | "large";
  presence?: "available" | "away" | "offline" | "dnd";
}

export const Avatar = memo(function Avatar({
  name,
  src,
  size = "medium",
  presence,
}: AvatarProps) {
  const [failedSource, setFailedSource] = useState<string>();
  const showImage = Boolean(src && failedSource !== src);
  const presenceLabel = presence
    ? presence === "available"
      ? "Available"
      : presence === "away"
        ? "Idle"
        : presence === "dnd" ? "Do not disturb" : "Offline"
    : undefined;

  return (
    <span
      className={`${styles.avatar} ${styles[`avatar_${size}`]}`}
      aria-hidden="true"
      title={presenceLabel ? `${name} · ${presenceLabel}` : name}
    >
      {showImage ? (
        // Avatars can be authenticated object URLs produced by the Matrix media
        // service, so framework image optimization is intentionally bypassed.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailedSource(src)}
        />
      ) : (
        <span>{initials(name)}</span>
      )}
      {presence ? <span className={`${styles.presence} ${styles[`presence_${presence}`]}`} /> : null}
    </span>
  );
});
