/** Event-ID deduplication is centralized here instead of distributed in UI stores. */
export class MatrixEventDeduplicator {
  private readonly eventIdsByRoom = new Map<string, Set<string>>();

  public accept(roomId: string, eventId: string | undefined): boolean {
    if (!eventId) return true;
    const seen = this.eventIdsByRoom.get(roomId) ?? new Set<string>();
    this.eventIdsByRoom.set(roomId, seen);
    if (seen.has(eventId)) return false;
    seen.add(eventId);
    return true;
  }

  public remember(roomId: string, eventId: string | undefined): void {
    if (!eventId) return;
    const seen = this.eventIdsByRoom.get(roomId) ?? new Set<string>();
    seen.add(eventId);
    this.eventIdsByRoom.set(roomId, seen);
  }

  public forget(roomId: string, eventId: string | undefined): void {
    if (!eventId) return;
    this.eventIdsByRoom.get(roomId)?.delete(eventId);
  }

  public reset(roomId?: string): void {
    if (roomId) this.eventIdsByRoom.delete(roomId);
    else this.eventIdsByRoom.clear();
  }
}
