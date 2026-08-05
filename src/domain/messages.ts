import type {
  OptimisticMessage,
  TimelineMessage,
  TransactionId,
  UserId,
} from "./models";

export interface CreateOptimisticMessageInput {
  readonly roomId: string;
  readonly senderId: UserId;
  readonly senderName: string;
  readonly senderAvatarUrl?: string;
  readonly body: string;
  readonly transactionId: TransactionId;
  readonly timestamp: number;
  readonly kind?: "text" | "notice";
}

export function createOptimisticMessage(
  input: CreateOptimisticMessageInput,
): OptimisticMessage {
  if (!input.body.trim()) {
    throw new Error("A message cannot be empty.");
  }
  if (!input.transactionId) {
    throw new Error("A transaction identifier is required.");
  }

  return {
    id: `local:${input.transactionId}`,
    roomId: input.roomId,
    senderId: input.senderId,
    senderName: input.senderName,
    senderAvatarUrl: input.senderAvatarUrl,
    timestamp: input.timestamp,
    kind: input.kind ?? "text",
    body: input.body,
    transactionId: input.transactionId,
    deliveryState: "sending",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
  };
}

export function isOptimisticMessage(
  message: TimelineMessage,
): message is OptimisticMessage {
  return (
    message.eventId === undefined &&
    message.transactionId !== undefined &&
    (message.deliveryState === "sending" || message.deliveryState === "failed") &&
    (message.kind === "text" || message.kind === "notice") &&
    message.body !== undefined
  );
}

export function markMessageFailed(
  message: OptimisticMessage,
): OptimisticMessage {
  return { ...message, deliveryState: "failed" };
}

/**
 * Retrying with the same transaction ID keeps Matrix sends idempotent. A new ID
 * can be supplied only when the calling SDK explicitly invalidated the old one.
 */
export function prepareMessageRetry(
  message: OptimisticMessage,
  transactionId: TransactionId = message.transactionId,
): OptimisticMessage {
  if (message.deliveryState !== "failed") return message;
  return {
    ...message,
    id:
      transactionId === message.transactionId
        ? message.id
        : `local:${transactionId}`,
    transactionId,
    deliveryState: "sending",
    sendAttempt: message.sendAttempt + 1,
  };
}

function mergeMatchingMessages(
  current: TimelineMessage,
  incoming: TimelineMessage,
): TimelineMessage {
  const serverVersion = incoming.eventId
    ? incoming
    : current.eventId
      ? current
      : incoming;
  const merged: TimelineMessage = {
    ...current,
    ...incoming,
    // The first rendered model owns the stable React/application key.
    id: current.id,
    eventId: serverVersion.eventId,
    transactionId:
      serverVersion.transactionId ??
      current.transactionId ??
      incoming.transactionId,
    deliveryState: serverVersion.eventId ? "sent" : incoming.deliveryState,
    sendAttempt: Math.max(current.sendAttempt, incoming.sendAttempt),
  };
  if (merged.kind === "redacted") {
    return { ...merged, body: undefined, formattedBody: undefined };
  }
  return merged;
}

function compareMessages(left: TimelineMessage, right: TimelineMessage): number {
  if (left.timestamp !== right.timestamp) return left.timestamp - right.timestamp;
  const leftIdentity = left.eventId ?? left.transactionId ?? left.id;
  const rightIdentity = right.eventId ?? right.transactionId ?? right.id;
  return leftIdentity.localeCompare(rightIdentity);
}

/**
 * Adds events without duplicates and replaces an optimistic local echo when the
 * server event carrying the same transaction ID arrives.
 */
export function reconcileTimeline(
  existing: readonly TimelineMessage[],
  incoming: readonly TimelineMessage[],
): TimelineMessage[] {
  const result: TimelineMessage[] = [];
  const byEventId = new Map<string, number>();
  const byTransactionId = new Map<string, number>();
  const byFallbackId = new Map<string, number>();

  const add = (message: TimelineMessage): void => {
    const matchIndex =
      (message.eventId ? byEventId.get(message.eventId) : undefined) ??
      (message.transactionId
        ? byTransactionId.get(message.transactionId)
        : undefined) ??
      byFallbackId.get(message.id);

    if (matchIndex !== undefined) {
      const previous = result[matchIndex];
      if (!previous) return;
      const merged = mergeMatchingMessages(previous, message);
      result[matchIndex] = merged;
      if (merged.eventId) byEventId.set(merged.eventId, matchIndex);
      if (merged.transactionId) {
        byTransactionId.set(merged.transactionId, matchIndex);
      }
      byFallbackId.set(merged.id, matchIndex);
      return;
    }

    const index = result.length;
    result.push(message);
    if (message.eventId) byEventId.set(message.eventId, index);
    if (message.transactionId) {
      byTransactionId.set(message.transactionId, index);
    }
    byFallbackId.set(message.id, index);
  };

  existing.forEach(add);
  incoming.forEach(add);
  return result.sort(compareMessages);
}

export function deduplicateTimeline(
  messages: readonly TimelineMessage[],
): TimelineMessage[] {
  return reconcileTimeline([], messages);
}

export function canSendMessage(body: string): boolean {
  return body.trim().length > 0;
}

export function canStartOptimisticSend(
  messages: readonly TimelineMessage[],
  transactionId: TransactionId,
): boolean {
  return Boolean(
    transactionId &&
      !messages.some((message) => message.transactionId === transactionId),
  );
}
