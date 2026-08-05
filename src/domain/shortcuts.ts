export type ShortcutContext =
  | "application"
  | "composer"
  | "conversation-list"
  | "timeline";

export type KeyboardIntent =
  | "focus-global-search"
  | "search-current-conversation"
  | "open-settings"
  | "dismiss"
  | "send-message"
  | "insert-newline"
  | "select-previous-conversation"
  | "select-next-conversation"
  | "open-selected-conversation"
  | "jump-to-latest";

export interface KeyboardEventLike {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly isComposing?: boolean;
  readonly repeat?: boolean;
}

export interface KeyboardShortcutResult {
  readonly intent: KeyboardIntent;
  readonly preventDefault: boolean;
}

export function mapKeyboardShortcut(
  event: KeyboardEventLike,
  context: ShortcutContext = "application",
): KeyboardShortcutResult | undefined {
  const key = event.key.toLocaleLowerCase("en-US");
  const primaryModifier = Boolean(event.ctrlKey || event.metaKey);

  // Let the input method consume every key, including Escape and Enter.
  if (event.isComposing) return undefined;

  if (key === "escape") {
    return { intent: "dismiss", preventDefault: true };
  }

  // Alt-modified keys may be OS or assistive-technology shortcuts.
  if (event.altKey) return undefined;

  if (primaryModifier && !event.shiftKey) {
    if (key === "k") {
      return { intent: "focus-global-search", preventDefault: true };
    }
    if (key === "f") {
      return {
        intent: "search-current-conversation",
        preventDefault: true,
      };
    }
    if (key === ",") {
      return { intent: "open-settings", preventDefault: true };
    }
  }

  if (primaryModifier) return undefined;

  if (context === "composer" && key === "enter") {
    if (event.repeat) return undefined;
    return event.shiftKey
      ? { intent: "insert-newline", preventDefault: false }
      : { intent: "send-message", preventDefault: true };
  }

  if (context === "conversation-list") {
    if (key === "arrowup") {
      return {
        intent: "select-previous-conversation",
        preventDefault: true,
      };
    }
    if (key === "arrowdown") {
      return {
        intent: "select-next-conversation",
        preventDefault: true,
      };
    }
    if (key === "enter") {
      return { intent: "open-selected-conversation", preventDefault: true };
    }
  }

  if (context === "timeline" && key === "end") {
    return { intent: "jump-to-latest", preventDefault: true };
  }
  return undefined;
}
