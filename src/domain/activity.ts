import type { ActivityItem } from "./models";

export function activityIdentity(item: ActivityItem): string {
  if (item.eventId) {
    return `${item.kind}\u0000${item.roomId ?? ""}\u0000${item.eventId}`;
  }
  if (item.roomId) return `${item.kind}\u0000${item.roomId}`;
  return item.kind;
}

export function deduplicateActivityItems(
  items: readonly ActivityItem[],
): ActivityItem[] {
  const byIdentity = new Map<string, ActivityItem>();
  for (const item of items) {
    const key = activityIdentity(item);
    const existing = byIdentity.get(key);
    if (!existing) {
      byIdentity.set(key, item);
      continue;
    }

    const newer = item.timestamp >= existing.timestamp ? item : existing;
    byIdentity.set(key, {
      ...newer,
      // Duplicate observations do not add to the count.
      count: Math.max(existing.count, item.count),
    });
  }

  return [...byIdentity.values()].sort((left, right) => {
    if (left.timestamp !== right.timestamp) return right.timestamp - left.timestamp;
    return activityIdentity(left).localeCompare(activityIdentity(right));
  });
}
