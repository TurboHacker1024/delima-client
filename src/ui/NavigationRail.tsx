"use client";

import { KeyboardEvent, useRef } from "react";
import { Activity, MessageCircle, Settings } from "lucide-react";
import type { DelimaSection } from "./types";
import styles from "./DelimaApp.module.css";

interface NavigationRailProps {
  selected: DelimaSection;
  activityCount: number;
  onNavigate(section: DelimaSection): void;
}

const destinations = [
  { id: "activity" as const, label: "Activity", Icon: Activity },
  { id: "chat" as const, label: "Chat", Icon: MessageCircle },
  { id: "settings" as const, label: "Settings", Icon: Settings },
];

export function NavigationRail({ selected, activityCount, onNavigate }: NavigationRailProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % destinations.length;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index - 1 + destinations.length) % destinations.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = destinations.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    refs.current[next]?.focus();
  }

  return (
    <nav className={styles.navigationRail} aria-label="Main navigation">
      {destinations.map(({ id, label, Icon }, index) => (
        <button
          ref={(element) => { refs.current[index] = element; }}
          type="button"
          key={id}
          className={selected === id ? styles.railSelected : ""}
          aria-current={selected === id ? "page" : undefined}
          title={label}
          onClick={() => onNavigate(id)}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          <span className={styles.railIcon}>
            <Icon aria-hidden="true" />
            {id === "activity" && activityCount > 0 ? (
              <span className={styles.railBadge} aria-label={`${activityCount} new activity items`}>
                {activityCount > 9 ? "9+" : activityCount}
              </span>
            ) : null}
          </span>
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
