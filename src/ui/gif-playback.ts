import type { MessageViewModel } from "./types";

const MAX_RECORDS = 3000;
const MAX_STILL_CACHE_BYTES = 16 * 1024 * 1024;
const STORAGE_PREFIX = "delima:gif-playback:v1:";
type PlaybackRecord = "pending" | "played";

/** Local playback state is independent of Matrix read receipts. */
export class GifPlaybackStore {
  private readonly records = new Map<string, PlaybackRecord>();
  private readonly manual = new Set<string>();
  private readonly pauseListeners = new Map<string, Set<() => void>>();
  private readonly stills = new Map<string, Blob>();
  private stillBytes = 0;
  private dirty = false;
  public readonly storageKey: string;

  constructor(account: string) {
    this.storageKey = STORAGE_PREFIX + encodeURIComponent(account);
    this.synchronize();
  }

  /** Merge other tabs' records without allowing an older pending value to erase playback. */
  synchronize(): void {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(this.storageKey) ?? "[]");
      if (Array.isArray(data)) {
        for (const entry of data.slice(-MAX_RECORDS)) {
          if (Array.isArray(entry) && typeof entry[0] === "string" && (entry[1] === "pending" || entry[1] === "played")) {
            if (!this.records.has(entry[0]) || entry[1] === "played") this.records.set(entry[0], entry[1]);
          }
        }
      }
    } catch { /* Playback still works for this session. */ }
  }

  private key(roomId: string, messageId: string): string {
    return JSON.stringify([roomId, messageId]);
  }

  register(roomId: string, message: MessageViewModel): boolean {
    // Encrypted events can acquire an attachment after the receipt advances.
    const possibleGif = message.attachment?.mimeType.split(";")[0].trim().toLowerCase() === "image/gif" ||
      message.decryptionState === "loading" || message.decryptionState === "unavailable";
    if (message.isOwn || message.isRedacted || !possibleGif) return false;
    const key = this.key(roomId, message.id);
    if (!this.records.has(key)) {
      this.records.set(key, "pending");
      this.dirty = true;
      return true;
    }
    return false;
  }

  isPending(roomId: string, messageId: string): boolean {
    return this.records.get(this.key(roomId, messageId)) === "pending";
  }

  isManual(roomId: string, messageId: string): boolean {
    return this.manual.has(this.key(roomId, messageId));
  }

  pauseManual(roomId: string, messageId: string): void {
    this.manual.delete(this.key(roomId, messageId));
  }

  clearManualRoom(roomId: string): void {
    const prefix = `${JSON.stringify([roomId]).slice(0, -1)},`;
    for (const key of this.manual) {
      if (key.startsWith(prefix)) this.manual.delete(key);
    }
  }

  pauseRoom(roomId: string): void {
    this.clearManualRoom(roomId);
    this.pauseListeners.get(roomId)?.forEach((listener) => listener());
  }

  onRoomPause(roomId: string, listener: () => void): () => void {
    const listeners = this.pauseListeners.get(roomId) ?? new Set<() => void>();
    listeners.add(listener);
    this.pauseListeners.set(roomId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.pauseListeners.delete(roomId);
    };
  }

  getStill(roomId: string, messageId: string, mediaId: string): Blob | undefined {
    const key = JSON.stringify([roomId, messageId, mediaId]);
    const still = this.stills.get(key);
    if (still) {
      this.stills.delete(key);
      this.stills.set(key, still);
    }
    return still;
  }

  rememberStill(roomId: string, messageId: string, mediaId: string, still: Blob): void {
    if (still.size > MAX_STILL_CACHE_BYTES) return;
    const key = JSON.stringify([roomId, messageId, mediaId]);
    const previous = this.stills.get(key);
    if (previous) this.stillBytes -= previous.size;
    this.stills.delete(key);
    this.stills.set(key, still);
    this.stillBytes += still.size;
    while (this.stillBytes > MAX_STILL_CACHE_BYTES) {
      const oldest = this.stills.keys().next().value;
      if (oldest === undefined) break;
      this.stillBytes -= this.stills.get(oldest)?.size ?? 0;
      this.stills.delete(oldest);
    }
  }

  markPlayed(roomId: string, messageId: string, manual = false): void {
    const key = this.key(roomId, messageId);
    this.records.delete(key);
    this.records.set(key, "played");
    if (manual) this.manual.add(key);
    this.dirty = true;
    this.flush();
  }

  flush(): void {
    if (!this.dirty) return;
    this.synchronize();
    while (this.records.size > MAX_RECORDS) {
      const oldest = this.records.keys().next().value;
      if (oldest === undefined) break;
      this.records.delete(oldest);
      this.manual.delete(oldest);
    }
    try { localStorage.setItem(this.storageKey, JSON.stringify([...this.records])); } catch { /* Storage is optional. */ }
    this.dirty = false;
  }
}

/** A tracker lives only while one conversation is open. Prepends are not new arrivals. */
export class GifUnreadTracker {
  private previousIds = new Set<string>();
  private initialized = false;
  private historyLoadPending = false;
  constructor(private readonly store: GifPlaybackStore, private readonly roomId: string) {}

  observe(messages: readonly MessageViewModel[], firstUnreadId?: string, ready = true, historyLoading = false): boolean {
    let changed = false;
    const register = (message: MessageViewModel) => { if (this.store.register(this.roomId, message)) changed = true; };
    const unreadIndex = firstUnreadId ? messages.findIndex(({ id }) => id === firstUnreadId) : -1;
    if (unreadIndex >= 0) {
      for (const message of messages.slice(unreadIndex)) register(message);
    }
    if (!ready || historyLoading) {
      if (this.initialized) this.historyLoadPending = true;
      return changed;
    }
    if (this.initialized && !this.historyLoadPending) {
      // A sync may insert an event between existing events because of timestamps.
      // Only consider entries after a shared event, so earlier history is not new.
      const firstSharedIndex = messages.findIndex(({ id }) => this.previousIds.has(id));
      if (this.previousIds.size === 0) {
        for (const message of messages) register(message);
      } else if (firstSharedIndex >= 0) {
        for (const message of messages.slice(firstSharedIndex + 1)) {
          if (!this.previousIds.has(message.id)) register(message);
        }
      }
    }
    this.previousIds = new Set(messages.map(({ id }) => id));
    this.initialized = true;
    this.historyLoadPending = false;
    return changed;
  }
}
