export interface TimelineViewportMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export function distanceFromTimelineBottom(
  metrics: TimelineViewportMetrics,
): number {
  return Math.max(
    0,
    metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop,
  );
}

export function isNearTimelineBottom(
  metrics: TimelineViewportMetrics,
  thresholdPx = 96,
): boolean {
  return distanceFromTimelineBottom(metrics) <= Math.max(0, thresholdPx);
}

export type TimelineFollowDecision =
  | "follow-latest"
  | "preserve-position"
  | "preserve-and-show-jump";

export interface DecideTimelineFollowInput {
  readonly update: "append" | "prepend" | "replace";
  readonly appendedMessageCount: number;
  readonly isConversationActive: boolean;
  readonly wasNearBottom: boolean;
}

/** New events follow only when the active reader was already near the bottom. */
export function decideTimelineFollow(
  input: DecideTimelineFollowInput,
): TimelineFollowDecision {
  if (input.update === "prepend" || input.appendedMessageCount <= 0) {
    return "preserve-position";
  }
  if (!input.isConversationActive) {
    return "preserve-and-show-jump";
  }
  if (input.wasNearBottom) return "follow-latest";
  return "preserve-and-show-jump";
}

export interface PrependScrollInput {
  readonly previousScrollTop: number;
  readonly previousScrollHeight: number;
  readonly nextScrollHeight: number;
}

/** Compensates for content inserted above the viewport without an animation. */
export function calculatePrependScrollTop(input: PrependScrollInput): number {
  const addedHeight = input.nextScrollHeight - input.previousScrollHeight;
  return Math.max(0, input.previousScrollTop + addedHeight);
}

export interface AnchorScrollInput {
  readonly previousScrollTop: number;
  readonly previousAnchorTop: number;
  readonly nextAnchorTop: number;
}

/** Prefer anchor compensation when the renderer can measure a stable event. */
export function calculateAnchoredScrollTop(input: AnchorScrollInput): number {
  return Math.max(
    0,
    input.previousScrollTop +
      (input.nextAnchorTop - input.previousAnchorTop),
  );
}

export type InitialTimelinePosition =
  | { readonly action: "restore"; readonly scrollTop: number }
  | { readonly action: "show-first-unread"; readonly eventId: string }
  | { readonly action: "show-latest" };

export interface DecideInitialTimelinePositionInput {
  readonly savedScrollTop?: number;
  readonly firstUnreadEventId?: string;
  readonly preferUnread: boolean;
}

export function decideInitialTimelinePosition(
  input: DecideInitialTimelinePositionInput,
): InitialTimelinePosition {
  if (
    input.savedScrollTop !== undefined &&
    Number.isFinite(input.savedScrollTop) &&
    input.savedScrollTop >= 0
  ) {
    return { action: "restore", scrollTop: input.savedScrollTop };
  }
  if (input.preferUnread && input.firstUnreadEventId) {
    return {
      action: "show-first-unread",
      eventId: input.firstUnreadEventId,
    };
  }
  return { action: "show-latest" };
}
