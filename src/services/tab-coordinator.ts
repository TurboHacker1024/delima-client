export type TabLeadership = "leader" | "follower";

interface LockLease {
  release(): Promise<void>;
}

export interface TabCoordinatorOptions {
  readonly locks?: LockManager;
  readonly channel?: BroadcastChannel | null;
}

export type BlockedUsersTabListener = (
  sessionId: string,
  userIds: readonly string[],
) => void;

/**
 * Keeps one Delima tab responsible for a Matrix session. This sits in front of
 * the SDK's crypto-store lock: it gives the second tab a clear, read-only
 * experience instead of letting it start a duplicate sync and then fail crypto
 * initialization. Older browsers retain the SDK's storage lock as a fallback.
 */
export class DelimaTabCoordinator {
  private readonly locks: LockManager | undefined;
  private scope: string | undefined;
  private lease: LockLease | null = null;
  private leadership: TabLeadership | undefined;
  private readonly channel: BroadcastChannel | null;
  private readonly blockedUsersListeners = new Set<BlockedUsersTabListener>();

  public constructor(options: TabCoordinatorOptions = {}) {
    this.locks = options.locks ?? safeLocks();
    this.channel =
      options.channel === undefined ? safeBroadcastChannel() : options.channel;
    this.channel?.addEventListener("message", this.onChannelMessage);
  }

  public get isLeader(): boolean {
    return this.leadership === "leader";
  }

  public subscribeBlockedUsers(listener: BlockedUsersTabListener): () => void {
    this.blockedUsersListeners.add(listener);
    return () => this.blockedUsersListeners.delete(listener);
  }

  public broadcastBlockedUsers(
    sessionId: string,
    userIds: readonly string[],
  ): void {
    if (!sessionId) return;
    this.channel?.postMessage({
      type: "blocked-users",
      sessionId,
      userIds: [...new Set(userIds.filter(Boolean))].sort(),
    });
  }

  private readonly onChannelMessage = (event: MessageEvent<unknown>): void => {
    if (!event.data || typeof event.data !== "object") return;
    const value = event.data as {
      readonly type?: unknown;
      readonly sessionId?: unknown;
      readonly userIds?: unknown;
    };
    if (
      value.type !== "blocked-users" ||
      typeof value.sessionId !== "string" ||
      !Array.isArray(value.userIds)
    ) return;
    const userIds = value.userIds.filter(
      (userId): userId is string => typeof userId === "string",
    );
    for (const listener of this.blockedUsersListeners) {
      listener(value.sessionId, userIds);
    }
  };

  public async claim(sessionId: string): Promise<TabLeadership> {
    if (this.scope === sessionId && this.leadership === "leader") return this.leadership;
    await this.release();
    this.scope = sessionId;

    if (!this.locks) {
      // MatrixSdkGateway retains its crypto-store lock in this browser class.
      // Without Web Locks we therefore avoid claiming a misleading leader.
      this.leadership = "leader";
      return this.leadership;
    }

    const lease = await acquireLease(this.locks, `delima:session-sync:${sessionId}`);
    if (!lease) {
      this.leadership = "follower";
      return this.leadership;
    }
    this.lease = lease;
    this.leadership = "leader";
    return this.leadership;
  }

  public async release(): Promise<void> {
    const lease = this.lease;
    this.lease = null;
    this.scope = undefined;
    this.leadership = undefined;
    await lease?.release();
  }

  public dispose(): void {
    this.channel?.removeEventListener("message", this.onChannelMessage);
    this.blockedUsersListeners.clear();
    this.channel?.close();
  }
}

function safeBroadcastChannel(): BroadcastChannel | null {
  try {
    return typeof window !== "undefined" &&
      typeof window.BroadcastChannel === "function"
      ? new window.BroadcastChannel("delima:account-privacy:v1")
      : null;
  } catch {
    return null;
  }
}

function safeLocks(): LockManager | undefined {
  try {
    return typeof navigator === "undefined" ? undefined : navigator.locks;
  } catch {
    return undefined;
  }
}

async function acquireLease(
  locks: LockManager,
  name: string,
): Promise<LockLease | null> {
  let resolveAvailability!: (available: boolean) => void;
  let rejectAvailability!: (error: unknown) => void;
  const availability = new Promise<boolean>((resolve, reject) => {
    resolveAvailability = resolve;
    rejectAvailability = reject;
  });
  let releaseHold!: () => void;
  const hold = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });

  let request: Promise<void>;
  try {
    request = locks.request<void>(name, { mode: "exclusive", ifAvailable: true }, async (lock) => {
      if (!lock) {
        resolveAvailability(false);
        return;
      }
      resolveAvailability(true);
      await hold;
    });
    void request.catch(rejectAvailability);
  } catch {
    return null;
  }

  try {
    if (!(await availability)) {
      await request.catch(() => undefined);
      return null;
    }
  } catch {
    await request.catch(() => undefined);
    return null;
  }

  let released = false;
  return {
    release: async () => {
      if (!released) {
        released = true;
        releaseHold();
      }
      await request.catch(() => undefined);
    },
  };
}
