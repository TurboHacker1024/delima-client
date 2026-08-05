import { beforeEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type {
  AppSession,
  Conversation,
  TimelineMessage,
} from "@/src/domain/models";
import type { DelimaStorage } from "@/src/storage";

const BLOCKED_USER_ID = "@blocked:example.test";

const session: AppSession = {
  id: "blocking-session",
  serverUrl: "https://example.test",
  userId: "@me:example.test",
  deviceId: "BLOCKING",
  accessToken: "access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

interface ControllerInternals {
  storage: DelimaStorage | null;
  session: AppSession | null;
  conversations: Conversation[];
  timelines: Map<string, TimelineMessage[]>;
  blockedUserIds: Set<string>;
  blockedUsersRevision: number;
  loadCachedWorkspace(session: AppSession): Promise<void>;
  applyBlockedUserIds(
    userIds: readonly string[],
    source: "cache" | "sync" | "local" | "broadcast",
  ): void;
  initializeSearchIndex(session: AppSession): Promise<void>;
}

function cachedConversation(): Conversation {
  return {
    id: "!room:example.test",
    name: "Previously blocked chat",
    participantCount: 2,
    participantNames: [],
    blockedParticipantIds: [BLOCKED_USER_ID],
    membership: "joined",
    isEncrypted: false,
    encryptionState: "unencrypted",
    isMuted: false,
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
  };
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

describe("DelimaController blocked-user cache coordination", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
  });

  it("does not let a deferred stale cache overwrite a cross-tab final unblock", async () => {
    const cachedBlockedUsers = deferred<readonly string[]>();
    const scrubBlockedUsers = vi.fn(async () => ({
      conversationsUpdated: 0,
      timelinesUpdated: 0,
      timelinesDeleted: 0,
      messagesRemoved: 0,
    }));
    const storage = {
      getConversations: vi.fn(async () => [cachedConversation()]),
      getDrafts: vi.fn(async () => []),
      getMetadata: vi.fn(async () => undefined),
      getCachedBlockedUserIds: vi.fn(() => cachedBlockedUsers.promise),
      getTimeline: vi.fn(async () => undefined),
      scrubBlockedUsers,
      putConversations: vi.fn(async () => undefined),
      close: vi.fn(),
    } as unknown as DelimaStorage;
    const controller = new DelimaController();
    const internal = controller as unknown as ControllerInternals;
    internal.storage = storage;
    internal.session = session;
    internal.blockedUserIds = new Set([BLOCKED_USER_ID]);
    internal.initializeSearchIndex = vi.fn(async () => undefined);

    const loading = internal.loadCachedWorkspace(session);
    internal.applyBlockedUserIds([], "broadcast");
    cachedBlockedUsers.resolve([BLOCKED_USER_ID]);
    await loading;

    expect([...internal.blockedUserIds]).toEqual([]);
    expect(internal.conversations[0]?.blockedParticipantIds).toBeUndefined();
    expect(scrubBlockedUsers).toHaveBeenCalledWith(session.id, new Set());
    controller.dispose();
  });
});
