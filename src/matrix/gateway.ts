import type {
  AppSession,
  ConnectionState,
  Conversation,
} from "../domain/models";
import {
  isMatrixContentUri,
  isSafeInlineImage,
  normalizeMimeType,
} from "../domain/media";
import { initialEncryptionTrustState } from "../domain/encryption-trust";
import {
  isBlockedDirectConversation,
  isDirectConversationPrivacyRestricted,
  normalizeBlockedUserIds,
} from "../domain/blocked-users";
import {
  EncryptionTrustService,
  type RequestAccountPassword,
} from "../services/encryption-trust-service";
import {
  prepareRestoredSession,
  requestPasswordSession,
  requestTokenSession,
} from "./authentication";
import type { MatrixClient } from "matrix-js-sdk/lib/client.js";
import { matrixDndStatusMessage, type AccountStatus } from "../domain/account-status";
import type { RoomModerationAction } from "../domain/room-moderation";
import { moderateRoom, readRoomMemberModeration, readRoomModeration } from "./moderation";
import { MatrixWorkspace } from "./workspace";
import { MatrixDirectCalls } from "./direct-calls";
import type { CallCommand } from "../domain/call";
import { isNonChatRoomType } from "./chat-rooms";
import { MatrixEventDeduplicator } from "./deduplicator";
import {
  MatrixGatewayError,
  isExpiredSessionError,
  mapLoginError,
  mapOperationError,
  mapSessionError,
} from "./errors";
import { MatrixEventBridge } from "./event-bridge";
import {
  ignoredUserIdsForClient,
  serverIgnoredUserIdsForClient,
  setIgnoredUserIdsForClient,
} from "./ignored-users";
import {
  MatrixEncryptionTrustAdapter,
  type PresentVerificationSas,
} from "./encryption-trust-adapter";
import { OfficialMatrixClientFactory } from "./factory";
import {
  conversationsForClient,
  createMatrixConversation,
  createTransactionId,
  downloadMatrixAttachment,
  editMatrixMessage,
  inviteMatrixUser,
  joinMatrixRoom,
  paginateRoom,
  redactMatrixEvent,
  retryMatrixDecryption,
  loadMatrixEventContext,
  scanMatrixRoomHistoryPage,
  searchMatrixPublicRooms,
  searchMatrixRoomEvents,
  searchMatrixUsers,
  sendMatrixAttachment,
  sendMatrixMessage,
  sendMatrixReaction,
  sendMatrixReadReceipt,
  sendMatrixTyping,
  setMatrixRoomMuted,
  timelineForRoom,
  updateMatrixInvitation,
} from "./operations";
import {
  normalizeMatrixRoom,
  rememberMatrixRoomAvatar,
  rememberMatrixRoomProfileAvatar,
} from "./normalize";
import type {
  MatrixClientFactory,
  MatrixClientHandle,
  MatrixSdkClient,
  MatrixSdkMember,
  MatrixSdkRoom,
  MatrixSdkVerificationRequest,
} from "./sdk-types";
import type {
  CryptoState,
  MatrixGateway,
  MatrixGatewayEvent,
  MatrixGatewayListener,
  MatrixSession,
  PasswordLoginRequest,
  RetryMessageRequest,
  SendMessageRequest,
  SendMessageResult,
  SyncOptions,
  TimelinePage,
  TokenLoginRequest,
} from "./types";

export interface MatrixSdkGatewayOptions {
  readonly factory?: MatrixClientFactory;
  readonly onSessionRefresh?: (session: MatrixSession) => Promise<void>;
  readonly now?: () => number;
  readonly isOnline?: () => boolean;
  readonly maxReconnectAttempts?: number;
}

interface MatrixCryptoStoreLease {
  release(): Promise<void>;
}

interface AvatarResolution {
  readonly url?: string;
  /** True when Delima verified and materialized the image into a blob URL. */
  readonly materialized: boolean;
}

function gatewayAbortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was cancelled.", "AbortError");
}

function throwIfGatewayAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw gatewayAbortReason(signal);
}

async function awaitGatewayAbortable<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return promise;
  throwIfGatewayAborted(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(gatewayAbortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function cryptoLeaseError(): MatrixGatewayError {
  return new MatrixGatewayError(
    "crypto-unavailable",
    "Delima encryption is already open for this account in another tab. Close that tab and try again.",
    true,
  );
}

/**
 * Rust crypto's IndexedDB is single-writer. A lifetime Web Lock prevents two
 * tabs on the same origin from opening the same account/device crypto store.
 * Browsers without Web Locks retain the SDK's prior best-effort behavior.
 */
export async function acquireMatrixCryptoStoreLease(
  storageNamespace: string,
): Promise<MatrixCryptoStoreLease | null> {
  let locks: LockManager | undefined;
  try {
    locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  } catch {
    // Some embedded browsers expose Navigator without a usable locks getter.
    // Treat that the same as an older browser without Web Locks support.
    return null;
  }
  if (!locks) return null;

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
  const lockName = `delima:matrix-crypto:${storageNamespace}`;
  let request: Promise<void>;
  try {
    request = locks.request<void>(
      lockName,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (!lock) {
          resolveAvailability(false);
          return;
        }
        resolveAvailability(true);
        await hold;
      },
    );
    void request.catch(rejectAvailability);
  } catch {
    throw cryptoLeaseError();
  }

  let acquired: boolean;
  try {
    acquired = await availability;
  } catch {
    await request.catch(() => undefined);
    throw cryptoLeaseError();
  }
  if (!acquired) {
    await request.catch(() => undefined);
    throw cryptoLeaseError();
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

export class MatrixSdkGateway implements MatrixGateway {
  public readonly workspace = new MatrixWorkspace(
    () => this.requireClient() as unknown as MatrixClient,
    (roomId) => this.assertDirectRoomNotBlocked(this.requireClient(), roomId),
    (userId) => this.ignoredUserIds.has(userId),
    (displayName) => this.emit({ type: "profile", displayName }),
    (roomId) => this.discoveredSpaceIds.has(roomId),
  );
  private readonly calls = new MatrixDirectCalls(
    (call) => this.emit({ type: "call", call }),
    (roomId) => this.canCallInRoom(roomId),
  );
  private static readonly SUMMARY_HYDRATION_CONCURRENCY = 4;
  private static readonly SUMMARY_PAGE_SIZE = 50;
  private static readonly SUMMARY_MAX_PAGES_PER_ROOM = 4;
  private static readonly SUMMARY_MAX_CONTINUATION_REQUESTS = 100;
  private static readonly PROFILE_AVATAR_HYDRATION_CONCURRENCY = 4;
  private static readonly PROFILE_AVATAR_RETRY_DELAY_MS = 30_000;
  private static readonly PROFILE_AVATAR_MAX_RETRIES = 5;
  private static readonly MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024;
  private readonly factory: MatrixClientFactory;
  private readonly now: () => number;
  private readonly isOnline: () => boolean;
  private readonly maxReconnectAttempts: number;
  private readonly subscribers = new Set<MatrixGatewayListener>();
  private readonly attemptedRoomTypeIds = new Set<string>();
  private readonly discoveredSpaceIds = new Set<string>();
  private roomTypeRequest: Promise<void> | undefined;
  private readonly deduplicator = new MatrixEventDeduplicator();
  private readonly eventBridge: MatrixEventBridge;
  private readonly paginationRequests = new Map<
    string,
    Promise<TimelinePage>
  >();
  private summaryHydrationRequest: Promise<void> | null = null;
  private readonly pendingSummaryRoomIds = new Set<string>();
  private readonly attemptedSummaryRoomIds = new Set<string>();
  private readonly memberHydrationRequests = new Map<string, Promise<void>>();
  private readonly roomModerationRequests = new Map<string, Promise<void>>();
  private readonly attemptedProfileAvatarUserIds = new Set<string>();
  private readonly pendingProfileAvatarUserIds = new Set<string>();
  private readonly profileAvatarRoomIdsByUser = new Map<string, Set<string>>();
  private readonly attemptedRoomAvatarRoomIds = new Set<string>();
  private readonly pendingRoomAvatarRoomIds = new Set<string>();
  private readonly resolvedProfileAvatarMxcByUser = new Map<string, string>();
  private readonly resolvedRoomAvatarMxcByRoom = new Map<string, string>();
  private readonly avatarRetryAfter = new Map<string, number>();
  private readonly avatarRetryCounts = new Map<string, number>();
  private readonly profileAvatarObjectUrls = new Set<string>();
  private readonly profileAvatarObjectUrlByMxc = new Map<string, string>();
  private readonly profileAvatarResolutionRequests = new Map<
    string,
    Promise<AvatarResolution>
  >();
  private profileAvatarHydrationRequest: Promise<void> | null = null;
  private profileAvatarRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly encryptedRoomIds = new Set<string>();
  private readonly confirmedUnencryptedRoomIds = new Set<string>();
  private readonly activeAttachmentUploads = new Map<
    string,
    Set<AbortController>
  >();
  private ignoredUserIds = new Set<string>();
  private readonly locallyPinnedIgnoredUserIds = new Set<string>();
  private ignoredUsersAuthoritative = false;
  private accountStatus: AccountStatus = "online";
  private presenceRequest: Promise<void> = Promise.resolve();
  private publishedPresence?: AccountStatus;
  private presenceUnsupported = false;
  private statusBeforeDnd?: string;
  private ignoredUserMutation: Promise<void> = Promise.resolve();
  private handle: MatrixClientHandle | null = null;
  private cryptoStoreLease: MatrixCryptoStoreLease | null = null;
  private started = false;
  private operationEpoch = 0;
  private _session: MatrixSession | null = null;
  private _cryptoState: CryptoState = "unsupported";
  private trustService: EncryptionTrustService | null = null;
  private unsubscribeTrust: (() => void) | null = null;
  private verificationPresenter: PresentVerificationSas | null = null;
  private pendingVerificationRequest: MatrixSdkVerificationRequest | null = null;
  private pendingVerificationRequestChangeListener: (() => void) | null = null;
  private trustInspectionTimer: ReturnType<typeof setTimeout> | null = null;
  private _connectionState: ConnectionState;
  private readonly onSessionRefresh?: MatrixSdkGatewayOptions["onSessionRefresh"];

  public constructor(options: MatrixSdkGatewayOptions = {}) {
    this.factory = options.factory ?? new OfficialMatrixClientFactory();
    this.onSessionRefresh = options.onSessionRefresh;
    this.now = options.now ?? Date.now;
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator === "undefined" ? true : navigator.onLine));
    this.maxReconnectAttempts = Math.max(
      1,
      Math.floor(options.maxReconnectAttempts ?? 8),
    );
    this._connectionState = {
      status: "idle",
      changedAt: this.now(),
      attempt: 0,
    };
    this.eventBridge = new MatrixEventBridge({
      deduplicator: this.deduplicator,
      getSession: () => this._session,
      getConnectionState: () => this._connectionState,
      getConversations: () => this.getConversations(),
      getTimeline: (roomId) => this.getTimeline(roomId),
      isOnline: this.isOnline,
      emit: (event) => this.emit(event),
      transition: (status, attempt, reason) =>
        this.transition(status, attempt, reason),
      onSessionStopped: () => {
        this.calls.detach();
        this.started = false;
        this.invalidateRunningOperations();
      },
      onRoomProjected: (room) => {
        this.calls.endIfRestricted();
        const client = this.handle?.client;
        const session = this._session;
        if (client && session) {
          this.queueMatrixAvatarHydration(
            client,
            session,
            this.operationEpoch,
            [room],
            true,
          );
          if (!room.currentState?.getStateEvents("m.room.create", "")) {
            this.checkMissingRoomTypes(client, session, this.operationEpoch);
          }
        }
      },
      onCryptoStateChanged: () => this.scheduleTrustInspection(),
      onIgnoredUsersChanged: () => {
        const client = this.handle?.client;
        const session = this._session;
        if (!client || !session) return;
        this.ignoredUsersAuthoritative = true;
        const serverUserIds = new Set(serverIgnoredUserIdsForClient(client));
        for (const userId of this.locallyPinnedIgnoredUserIds) {
          if (serverUserIds.has(userId)) {
            this.locallyPinnedIgnoredUserIds.delete(userId);
          }
        }
        this.applyIgnoredUsers(
          client,
          session,
          new Set([...serverUserIds, ...this.locallyPinnedIgnoredUserIds]),
          "sync",
          true,
        );
      },
      onInitialSync: () => {
        const client = this.handle?.client;
        const session = this._session;
        if (!client || !session || this.ignoredUsersAuthoritative || this.ignoredUserIds.size) return;
        this.ignoredUsersAuthoritative = true;
        this.applyIgnoredUsers(client, session, new Set(serverIgnoredUserIdsForClient(client)), "sync", true);
      },
      onIncomingVerificationRequest: (request) =>
        this.rememberIncomingVerificationRequest(request),
    });
  }

  public get connectionState(): ConnectionState {
    return this._connectionState;
  }

  public get cryptoState(): CryptoState {
    return this._cryptoState;
  }

  public get encryptionTrustState() {
    return (
      this.trustService?.getState() ??
      initialEncryptionTrustState(this.now())
    );
  }

  public get currentSession(): MatrixSession | null {
    return this._session;
  }

  public subscribe(listener: MatrixGatewayListener): () => void {
    this.subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.subscribers.delete(listener);
    };
  }

  public async login(request: PasswordLoginRequest): Promise<MatrixSession> {
    try {
      const session = await requestPasswordSession(
        this.factory,
        request,
        this.now,
      );
      await this.activateSession(session);
      return session;
    } catch (error) {
      throw mapLoginError(error);
    }
  }

  public async loginWithToken(
    request: TokenLoginRequest,
  ): Promise<MatrixSession> {
    try {
      const session = await requestTokenSession(this.factory, request, this.now);
      await this.activateSession(session);
      return session;
    } catch (error) {
      throw mapLoginError(error);
    }
  }

  public async restoreSession(
    session: AppSession | MatrixSession,
  ): Promise<MatrixSession> {
    try {
      const restored = prepareRestoredSession(session, this.now);
      await this.activateSession(restored);
      return this.requireSession();
    } catch (error) {
      throw mapSessionError(error);
    }
  }

  public async start(options: SyncOptions = {}): Promise<void> {
    const client = this.requireClient();
    const session = this.requireSession();
    if (this.started) return;
    const epoch = this.beginOperationRun();
    this.started = true;
    this.eventBridge.attach(client);
    const callClient = client as unknown as MatrixClient;
    if (typeof callClient.createCall === "function") this.calls.attach(callClient);
    this.transition("connecting", 0);
    this.applyIgnoredUsers(
      client,
      session,
      ignoredUserIdsForClient(client),
      "cache",
      true,
    );
    await this.refreshRoomEncryptionBeliefs(client);
    if (!this.isCurrent(client, session, epoch)) return;
    this.emit({
      type: "conversations",
      conversations: this.getConversations(),
      source: "cache",
    });

    try {
      await client.startClient({
        threadSupport: true,
        initialSyncLimit: Math.max(
          1,
          Math.min(100, Math.floor(options.initialTimelineLimit ?? 30)),
        ),
        lazyLoadMembers: options.lazyLoadMembers ?? true,
        pendingEventOrdering: "chronological",
        // Handles without the live request policy still start fail-closed.
        ...(this.handle?.setSyncPresencePolicy ? {} : {
          disablePresence: !this.ignoredUsersAuthoritative || this.ignoredUserIds.size > 0,
        }),
      });
      if (!this.isCurrent(client, session, epoch)) return;
      this.publishAccountPresence(client);
      if (this.isCurrent(client, session, epoch)) {
        this.emit({
          type: "conversations",
          conversations: this.getConversations(),
          // matrix-js-sdk startClient() starts the sync loop but resolves
          // before PREPARED. Only EventBridge may label a network-prepared
          // snapshot as authoritative `sync` data.
          source: "cache",
        });
      }
    } catch (error) {
      if (!this.isCurrent(client, session, epoch)) return;
      this.started = false;
      this.invalidateRunningOperations();
      this.eventBridge.detach();
      client.stopClient();
      const mapped = mapOperationError(error, "sync-failed");
      this.transition(this.isOnline() ? "sync-error" : "offline", 0, "network");
      this.emit({ type: "error", error: mapped.toJSON() });
      throw mapped;
    }
  }

  public stop(): void {
    this.calls.detach();
    this.started = false;
    this.invalidateRunningOperations();
    this.eventBridge.detach();
    this.handle?.client.stopClient();
    this.transition("idle", 0);
  }

  public async dispose(): Promise<void> {
    await this.releaseCurrentClient();
    this.transition("idle", 0);
  }

  public getConversations(): ReturnType<MatrixGateway["getConversations"]> {
    const client = this.handle?.client;
    const session = this._session;
    if (!client || !session) return [];
    return conversationsForClient(client, session)
      .filter((conversation) => conversation.blockedInvite !== true && !this.isNonChatRoom(conversation.id))
      .map((conversation) => this.withRoomEncryptionBelief(conversation));
  }

  public isNonChatRoom(roomId: string): boolean {
    return this.eventBridge.isNonChatRoom(roomId, this.handle?.client.getRoom(roomId));
  }

  public getIgnoredUserIds(): readonly string[] {
    return [...this.ignoredUserIds].sort();
  }

  public setAccountStatus(status: AccountStatus, publish = false): void {
    this.accountStatus = status;
    if (this.started && this.handle) this.publishAccountPresence(this.handle.client, publish);
  }

  private effectiveAccountStatus(): AccountStatus {
    // Matrix doesn't offer presence visibility per blocked user.
    return this.ignoredUserIds.size || !this.ignoredUsersAuthoritative ? "offline" : this.accountStatus;
  }

  private publishAccountPresence(client: MatrixSdkClient, write = false): void {
    const effective = this.effectiveAccountStatus();
    const matrixPresence = (value: AccountStatus) => value === "online" || value === "offline" ? value : "unavailable";
    if (this.handle?.setSyncPresencePolicy) {
      this.handle.setSyncPresencePolicy(matrixPresence(effective));
    } else {
      void client.setSyncPresence?.(effective === "online" ? undefined : matrixPresence(effective)).catch(() => undefined);
    }
    // A sync poll can stop Delima from marking the account online, but it
    // doesn't publish an explicit Offline state or Delima's DND message.
    if ((!this.ignoredUsersAuthoritative && !this.ignoredUserIds.size) ||
      (!write && effective === this.publishedPresence) || !client.setPresence) return;
    const epoch = this.operationEpoch;
    this.presenceRequest = this.presenceRequest.then(async () => {
      if (this.handle?.client !== client || !this.started || epoch !== this.operationEpoch ||
        (this.presenceUnsupported && !write) ||
        effective !== this.effectiveAccountStatus()) return;
      if (!write && effective === this.publishedPresence) return;
      try {
        const userId = this.requireSession().userId;
        const current = await client.getPresence?.(userId).catch(() => undefined);
        if (this.handle?.client !== client || !this.started || epoch !== this.operationEpoch ||
          effective !== this.effectiveAccountStatus()) return;
        const wasDnd = this.publishedPresence === "dnd";
        const currentMessage = typeof current?.status_msg === "string" ? current.status_msg : undefined;
        let statusMessage = currentMessage;
        if (effective === "dnd") {
          statusMessage = matrixDndStatusMessage;
        } else if (currentMessage === matrixDndStatusMessage || (wasDnd && !currentMessage)) {
          statusMessage = this.statusBeforeDnd ?? "";
        }
        await client.setPresence?.({
          presence: matrixPresence(effective),
          ...(statusMessage !== undefined ? { status_msg: statusMessage } : {}),
        });
        if (this.handle?.client !== client || !this.started || epoch !== this.operationEpoch) return;
        if (!wasDnd && effective === "dnd") this.statusBeforeDnd = currentMessage === matrixDndStatusMessage ? undefined : currentMessage;
        this.presenceUnsupported = false;
        this.publishedPresence = effective;
        if (effective === this.effectiveAccountStatus()) this.emit({ type: "presence-write" });
      } catch (error) {
        if (this.handle?.client !== client || !this.started || epoch !== this.operationEpoch ||
          effective !== this.effectiveAccountStatus()) return;
        const response = error as { httpStatus?: number; errcode?: string } | null;
        this.presenceUnsupported = response?.errcode === "M_UNRECOGNIZED" || [404, 501].includes(response?.httpStatus ?? 0);
        this.emit({ type: "presence-write", problem: this.presenceUnsupported ? "unsupported" : "failed" });
      }
    });
  }

  public seedIgnoredUserIds(userIds: readonly string[]): void {
    const client = this.requireClient();
    const session = this.requireSession();
    this.applyIgnoredUsers(
      client,
      session,
      new Set([...this.ignoredUserIds, ...userIds]),
      "cache",
      true,
    );
  }

  public async refreshIgnoredUserIds(): Promise<readonly string[]> {
    const client = this.requireClient();
    const session = this.requireSession();
    if (!client.getAccountDataFromServer) {
      throw new MatrixGatewayError(
        "privacy-blocked",
        "The server privacy list is not available yet.",
        true,
      );
    }
    const serverUserIds = await this.fetchServerIgnoredUserIds(client);
    this.ignoredUsersAuthoritative = true;
    for (const userId of this.locallyPinnedIgnoredUserIds) {
      if (serverUserIds.has(userId)) {
        this.locallyPinnedIgnoredUserIds.delete(userId);
      }
    }
    this.applyIgnoredUsers(
      client,
      session,
      new Set([...serverUserIds, ...this.locallyPinnedIgnoredUserIds]),
      "sync",
      true,
    );
    return this.getIgnoredUserIds();
  }

  public setUserIgnored(userId: string, ignored: boolean): Promise<void> {
    const normalizedUserId = userId.trim();
    const session = this.requireSession();
    if (!/^@[^\s:]+:[^\s]+$/u.test(normalizedUserId)) {
      return Promise.reject(
        new MatrixGatewayError(
          "privacy-blocked",
          "Enter a complete Matrix account address.",
          true,
        ),
      );
    }
    if (normalizedUserId === session.userId) {
      return Promise.reject(
        new MatrixGatewayError(
          "privacy-blocked",
          "You cannot block your own Matrix account.",
          true,
        ),
      );
    }
    const request = this.ignoredUserMutation.then(async () => {
      const client = this.requireClient();
      const activeSession = this.requireSession();
      if (ignored) {
        this.locallyPinnedIgnoredUserIds.add(normalizedUserId);
        const optimistic = new Set(this.ignoredUserIds);
        optimistic.add(normalizedUserId);
        // Hide immediately. A failed server write must never make blocked
        // content flash back into the application.
        this.applyIgnoredUsers(
          client,
          activeSession,
          optimistic,
          "local",
          true,
        );
      }
      if (!client.setIgnoredUsers) {
        throw new MatrixGatewayError(
          "privacy-blocked",
          "Blocked people cannot be changed on this server.",
          false,
        );
      }
      const next = client.getAccountDataFromServer
        ? new Set(await this.fetchServerIgnoredUserIds(client))
        : new Set(this.ignoredUserIds);
      this.ignoredUsersAuthoritative = Boolean(
        client.getAccountDataFromServer,
      );
      for (const pinnedUserId of this.locallyPinnedIgnoredUserIds) {
        next.add(pinnedUserId);
      }
      if (ignored) next.add(normalizedUserId);
      else next.delete(normalizedUserId);
      await client.setIgnoredUsers([...next].sort());
      if (this.handle?.client !== client || this._session?.id !== activeSession.id) {
        return;
      }
      if (!ignored) {
        this.locallyPinnedIgnoredUserIds.delete(normalizedUserId);
      }
      this.applyIgnoredUsers(
        client,
        activeSession,
        next,
        "local",
        true,
      );
    });
    this.ignoredUserMutation = request.catch(() => undefined);
    return request;
  }

  public getTimeline(roomId: string): ReturnType<MatrixGateway["getTimeline"]> {
    const session = this.requireSession();
    const client = this.requireClient();
    return timelineForRoom(
      client,
      session,
      roomId,
      this.deduplicator,
    );
  }

  /**
   * Initial sync normally supplies a recent timeline window for every room.
   * Homeserver/SDK caches can occasionally leave a room with only state or
   * relation events, though, which gives Delima neither a preview nor a stable
   * activity timestamp. Repair only those unresolved rooms, with bounded
   * concurrency, until the first displayable event or the true beginning.
   */
  public hydrateConversationSummaries(): Promise<void> {
    if (this._connectionState.status !== "connected") {
      return Promise.resolve();
    }
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    this.checkMissingRoomTypes(client, session, epoch);
    this.queueMatrixAvatarHydration(client, session, epoch);
    for (const conversation of this.getConversations()) {
      if (
        conversation.membership !== "invited" &&
        conversation.lastActivityAt === undefined &&
        !this.attemptedSummaryRoomIds.has(conversation.id)
      ) {
        this.pendingSummaryRoomIds.add(conversation.id);
      }
    }
    if (this.summaryHydrationRequest) return this.summaryHydrationRequest;
    if (this.pendingSummaryRoomIds.size === 0) return Promise.resolve();
    return this.startSummaryHydration(client, session, epoch);
  }

  private checkMissingRoomTypes(client: MatrixSdkClient, session: MatrixSession, epoch: number): void {
    const readState = client.getStateEvent?.bind(client);
    if (this.roomTypeRequest || !readState ||
      this._connectionState.status !== "connected" || !this.isCurrent(client, session, epoch)) return;

    const rooms = client.getRooms().filter((room) =>
      room.getMyMembership?.() === "join" &&
      room.currentState &&
      !room.currentState.getStateEvents("m.room.create", "") &&
      !this.attemptedRoomTypeIds.has(room.roomId) && !this.isNonChatRoom(room.roomId),
    ).slice(0, MatrixSdkGateway.SUMMARY_HYDRATION_CONCURRENCY);
    if (!rooms.length) return;

    // A restored or lazy room can have a usable timeline before the SDK has
    // its creation state. Check only those joined rooms, a few at a time.
    const request = Promise.all(rooms.map(async (room) => {
      this.attemptedRoomTypeIds.add(room.roomId);
      try {
        const create = await readState(room.roomId, "m.room.create", "");
        if (this.isCurrent(client, session, epoch) && client.getRoom(room.roomId) === room) {
          if (create.type === "m.space") this.discoveredSpaceIds.add(room.roomId);
          if (isNonChatRoomType(create.type)) this.eventBridge.hideNonChatRoom(room.roomId);
        }
      } catch {
        // A missing or forbidden response does not identify the room as a Space.
      }
    })).then(() => undefined).finally(() => {
      if (this.roomTypeRequest !== request) return;
      this.roomTypeRequest = undefined;
      this.checkMissingRoomTypes(client, session, epoch);
    });
    this.roomTypeRequest = request;
  }

  /**
   * Lazy member loading is valuable for large rooms. For Teams-sized chats we
   * can afford one full, SDK-single-flighted member request and then expose a
   * truthful list. Rooms over the threshold keep only the summary count.
   */
  public hydrateRoomMembers(roomId: string, maxMembers = 10): Promise<void> {
    const current = this.memberHydrationRequests.get(roomId);
    if (current) return current;
    if (this._connectionState.status !== "connected") {
      return Promise.resolve();
    }
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const room = client.getRoom(roomId);
    const boundedMaximum = Math.max(2, Math.min(10, Math.floor(maxMembers)));
    const joinedCount = room?.getJoinedMemberCount?.();
    if (room) {
      // Even large rooms can safely resolve their explicit room photo and the
      // handful of people already visible in the recent timeline.
      this.queueMatrixAvatarHydration(client, session, epoch, [room], true);
    }
    if (room?.membersLoaded?.() === true) {
      if (this.isCurrent(client, session, epoch)) {
        this.emitRoomConversation(client, session, room, true);
        this.queueMatrixAvatarHydration(client, session, epoch, [room], true);
      }
      return Promise.resolve();
    }
    if (
      !room ||
      room.getMyMembership?.() !== "join" ||
      !Number.isFinite(joinedCount) ||
      joinedCount! < 1 ||
      joinedCount! > boundedMaximum ||
      !room.loadMembersIfNeeded
    ) {
      return Promise.resolve();
    }
    const request = room
      .loadMembersIfNeeded()
      .then(() => {
        if (
          !this.isCurrent(client, session, epoch) ||
          client.getRoom(roomId) !== room
        ) {
          return;
        }
        this.emitRoomConversation(client, session, room, true);
        this.queueMatrixAvatarHydration(client, session, epoch, [room], true);
      })
      .catch(() => {
        // The existing count/known names remain truthful. Opening a room must
        // never fail just because its optional member expansion did.
      })
      .finally(() => {
        if (this.memberHydrationRequests.get(roomId) === request) {
          this.memberHydrationRequests.delete(roomId);
        }
      });
    this.memberHydrationRequests.set(roomId, request);
    return request;
  }

  /**
   * Matrix 1.11 media may require Authorization, which a normal <img> request
   * cannot provide. Resolve raw room/member MXCs into bounded, in-memory blob
   * URLs in the background. Small-room rosters are safe to hydrate; large
   * rooms contribute only their explicit room photo and recent visible senders.
   */
  private queueMatrixAvatarHydration(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
    rooms: readonly MatrixSdkRoom[] = client.getRooms(),
    includeRecentTimelineMembers = false,
  ): void {
    if (!this.isCurrent(client, session, epoch) || !client.mxcUrlToHttp) {
      return;
    }

    const now = this.now();
    for (const room of rooms) {
      const roomAvatarMxc = this.roomAvatarMxc(room);
      const roomKey = `room:${room.roomId}`;
      if (
        roomAvatarMxc &&
        this.attemptedRoomAvatarRoomIds.has(room.roomId) &&
        this.resolvedRoomAvatarMxcByRoom.get(room.roomId) !== roomAvatarMxc
      ) {
        this.attemptedRoomAvatarRoomIds.delete(room.roomId);
        this.avatarRetryAfter.delete(roomKey);
      }
      if (
        roomAvatarMxc &&
        !this.attemptedRoomAvatarRoomIds.has(room.roomId) &&
        !this.pendingRoomAvatarRoomIds.has(room.roomId) &&
        (this.avatarRetryAfter.get(roomKey) ?? 0) <= now
      ) {
        this.pendingRoomAvatarRoomIds.add(room.roomId);
      }

      for (const member of this.avatarMembersForRoom(
        client,
        room,
        session.userId,
        includeRecentTimelineMembers,
      )) {
        const memberMxc = this.memberAvatarMxc(member);
        const roomIds =
          this.profileAvatarRoomIdsByUser.get(member.userId) ??
          new Set<string>();
        roomIds.add(room.roomId);
        this.profileAvatarRoomIdsByUser.set(member.userId, roomIds);
        if (
          memberMxc &&
          this.attemptedProfileAvatarUserIds.has(member.userId) &&
          this.resolvedProfileAvatarMxcByUser.get(member.userId) !== memberMxc
        ) {
          this.attemptedProfileAvatarUserIds.delete(member.userId);
          this.avatarRetryAfter.delete(`user:${member.userId}`);
        }
        if (
          member.userId === session.userId ||
          this.ignoredUserIds.has(member.userId) ||
          this.attemptedProfileAvatarUserIds.has(member.userId) ||
          this.pendingProfileAvatarUserIds.has(member.userId) ||
          (this.avatarRetryAfter.get(`user:${member.userId}`) ?? 0) > now
        ) {
          continue;
        }
        if (!memberMxc && !client.getProfileInfo) continue;
        this.pendingProfileAvatarUserIds.add(member.userId);
      }
    }

    if (
      this.profileAvatarHydrationRequest ||
      this.pendingProfileAvatarUserIds.size +
        this.pendingRoomAvatarRoomIds.size ===
        0
    ) {
      return;
    }
    void this.startProfileAvatarHydration(client, session, epoch);
  }

  private directUserIdFromAccountData(
    client: MatrixSdkClient,
    roomId: string,
  ): string | undefined {
    try {
      const content = client.getAccountData?.("m.direct")?.getContent();
      for (const [userId, roomIds] of Object.entries(content ?? {})) {
        if (
          userId.startsWith("@") &&
          Array.isArray(roomIds) &&
          roomIds.includes(roomId)
        ) {
          return userId;
        }
      }
    } catch {
      // A malformed m.direct event is ignored in favor of room summaries.
    }
    return undefined;
  }

  private memberForUser(
    room: MatrixSdkRoom,
    userId: string,
  ): MatrixSdkMember | undefined {
    try {
      return (
        room.getMember?.(userId) ??
        (room.getJoinedMembers?.() ?? room.getMembers?.() ?? []).find(
          (member) => member.userId === userId,
        )
      );
    } catch {
      return undefined;
    }
  }

  private directRoomCounterpart(
    client: MatrixSdkClient,
    room: MatrixSdkRoom,
    currentUserId: string,
  ): MatrixSdkMember | undefined {
    const mappedUserId = this.directUserIdFromAccountData(client, room.roomId);
    if (mappedUserId && mappedUserId !== currentUserId) {
      let fallbackMember: MatrixSdkMember | undefined;
      try {
        fallbackMember = room.getAvatarFallbackMember?.();
      } catch {
        // Continue with loaded room members.
      }
      return (
        this.memberForUser(room, mappedUserId) ??
        (fallbackMember?.userId === mappedUserId
          ? fallbackMember
          : { userId: mappedUserId })
      );
    }
    if (
      room.getMyMembership?.() !== "join" ||
      room.getJoinedMemberCount?.() !== 2
    ) {
      return undefined;
    }
    let fallbackMember: MatrixSdkMember | undefined;
    try {
      fallbackMember = room.getAvatarFallbackMember?.();
    } catch {
      // Continue with loaded room members.
    }
    if (fallbackMember?.userId !== currentUserId) return fallbackMember;
    return (room.getJoinedMembers?.() ?? room.getMembers?.() ?? []).find(
      (member) =>
        member.userId !== currentUserId &&
        (member.membership === undefined || member.membership === "join"),
    );
  }

  private avatarMembersForRoom(
    client: MatrixSdkClient,
    room: MatrixSdkRoom,
    currentUserId: string,
    includeRecentTimelineMembers: boolean,
  ): readonly MatrixSdkMember[] {
    const members = new Map<string, MatrixSdkMember>();
    const add = (member: MatrixSdkMember | null | undefined): void => {
      if (
        member &&
        member.userId !== currentUserId &&
        !this.ignoredUserIds.has(member.userId) &&
        (member.membership === undefined ||
          member.membership === "join" ||
          member.membership === "invite")
      ) {
        members.set(member.userId, member);
      }
    };
    add(this.directRoomCounterpart(client, room, currentUserId));

    const joinedCount = room.getJoinedMemberCount?.();
    if (
      typeof joinedCount === "number" &&
      Number.isFinite(joinedCount) &&
      joinedCount <= 10
    ) {
      for (const member of room.getJoinedMembers?.() ?? room.getMembers?.() ?? []) {
        add(member);
      }
    }

    if (includeRecentTimelineMembers) {
      const recentEvents = room.getLiveTimeline().getEvents().slice(-20);
      for (const event of recentEvents) {
        const senderId = event.getSender();
        if (senderId && senderId !== currentUserId) {
          add(this.memberForUser(room, senderId));
        }
      }
    }
    return [...members.values()];
  }

  private memberAvatarMxc(
    member: MatrixSdkMember | null | undefined,
  ): string | undefined {
    try {
      const mxcUrl = member?.getMxcAvatarUrl?.();
      return isMatrixContentUri(mxcUrl) ? mxcUrl : undefined;
    } catch {
      return undefined;
    }
  }

  private roomAvatarMxc(room: MatrixSdkRoom): string | undefined {
    try {
      const mxcUrl = room.getMxcAvatarUrl?.() ?? undefined;
      return isMatrixContentUri(mxcUrl) ? mxcUrl : undefined;
    } catch {
      return undefined;
    }
  }

  private startProfileAvatarHydration(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
  ): Promise<void> {
    type AvatarTarget =
      | { readonly kind: "room"; readonly id: string }
      | { readonly kind: "user"; readonly id: string };
    const nextTarget = (): AvatarTarget | undefined => {
      const roomId = this.pendingRoomAvatarRoomIds.values().next().value;
      if (typeof roomId === "string") {
        this.pendingRoomAvatarRoomIds.delete(roomId);
        this.attemptedRoomAvatarRoomIds.add(roomId);
        return { kind: "room", id: roomId };
      }
      const userId = this.pendingProfileAvatarUserIds.values().next().value;
      if (typeof userId !== "string") return undefined;
      this.pendingProfileAvatarUserIds.delete(userId);
      this.attemptedProfileAvatarUserIds.add(userId);
      return { kind: "user", id: userId };
    };
    const hydrateNext = async (): Promise<void> => {
      while (this.isCurrent(client, session, epoch)) {
        const target = nextTarget();
        if (!target) return;
        const targetKey = `${target.kind}:${target.id}`;
        let materialized = false;
        try {
          if (target.kind === "room") {
            const room = client.getRoom(target.id);
            const mxcUrl = room ? this.roomAvatarMxc(room) : undefined;
            const resolved = await this.resolveProfileAvatar(client, mxcUrl);
            materialized = !mxcUrl || resolved.materialized;
            if (room && resolved.url && this.isCurrent(client, session, epoch)) {
              if (mxcUrl) {
                this.resolvedRoomAvatarMxcByRoom.set(room.roomId, mxcUrl);
              }
              rememberMatrixRoomAvatar(room, resolved.url);
              this.emitRoomConversation(client, session, room, true);
            }
          } else {
            const affectedRooms = [
              ...(this.profileAvatarRoomIdsByUser.get(target.id) ?? []),
            ].flatMap((roomId) => {
              const room = client.getRoom(roomId);
              return room ? [room] : [];
            });
            const memberMxc = affectedRooms
              .map((room) =>
                this.memberAvatarMxc(
                  this.memberForUser(room, target.id) ??
                    this.directRoomCounterpart(client, room, session.userId),
                ),
              )
              .find(Boolean);
            const profile = memberMxc
              ? undefined
              : await client.getProfileInfo?.(target.id, "avatar_url");
            const sourceMxc = memberMxc ?? profile?.avatar_url;
            const resolved = await this.resolveProfileAvatar(
              client,
              sourceMxc,
            );
            materialized =
              !isMatrixContentUri(sourceMxc) || resolved.materialized;
            if (resolved.url && this.isCurrent(client, session, epoch)) {
              if (isMatrixContentUri(sourceMxc)) {
                this.resolvedProfileAvatarMxcByUser.set(
                  target.id,
                  sourceMxc,
                );
              }
              for (const room of affectedRooms) {
                rememberMatrixRoomProfileAvatar(room, target.id, resolved.url);
                this.emitRoomConversation(client, session, room, true);
                this.emit({
                  type: "messages",
                  roomId: room.roomId,
                  messages: this.getTimeline(room.roomId),
                  mode: "replace",
                });
              }
            }
          }
        } catch {
          // Avatar media is auxiliary; initials remain available.
        } finally {
          const canMaterialize =
            Boolean(client.getAccessToken?.()) &&
            typeof URL.createObjectURL === "function";
          if (materialized || !canMaterialize) {
            this.avatarRetryAfter.delete(targetKey);
            this.avatarRetryCounts.delete(targetKey);
          } else {
            const retryCount = (this.avatarRetryCounts.get(targetKey) ?? 0) + 1;
            this.avatarRetryCounts.set(targetKey, retryCount);
            if (retryCount >= MatrixSdkGateway.PROFILE_AVATAR_MAX_RETRIES) {
              this.avatarRetryAfter.delete(targetKey);
            } else {
              if (target.kind === "room") {
                this.attemptedRoomAvatarRoomIds.delete(target.id);
              } else {
                this.attemptedProfileAvatarUserIds.delete(target.id);
              }
              this.avatarRetryAfter.set(
                targetKey,
                this.now() +
                  Math.min(
                    5 * 60_000,
                    MatrixSdkGateway.PROFILE_AVATAR_RETRY_DELAY_MS *
                      2 ** Math.min(4, retryCount - 1),
                  ),
              );
              this.scheduleProfileAvatarRetry(client, session, epoch);
            }
          }
        }
      }
    };
    const workers = Math.min(
      MatrixSdkGateway.PROFILE_AVATAR_HYDRATION_CONCURRENCY,
      this.pendingProfileAvatarUserIds.size +
        this.pendingRoomAvatarRoomIds.size,
    );
    const request = Promise.all(
      Array.from({ length: workers }, () => hydrateNext()),
    )
      .then(() => undefined)
      .finally(() => {
        if (this.profileAvatarHydrationRequest !== request) return;
        this.profileAvatarHydrationRequest = null;
        if (
          this.pendingProfileAvatarUserIds.size +
            this.pendingRoomAvatarRoomIds.size >
            0 &&
          this.isCurrent(client, session, epoch)
        ) {
          void this.startProfileAvatarHydration(client, session, epoch);
        }
      });
    this.profileAvatarHydrationRequest = request;
    return request;
  }

  private scheduleProfileAvatarRetry(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
  ): void {
    if (
      this.profileAvatarRetryTimer ||
      !this.isCurrent(client, session, epoch)
    ) {
      return;
    }
    const earliestRetry = Math.min(...this.avatarRetryAfter.values());
    if (!Number.isFinite(earliestRetry)) return;
    const delay = Math.max(250, earliestRetry - this.now());
    const timer = setTimeout(() => {
      if (this.profileAvatarRetryTimer !== timer) return;
      this.profileAvatarRetryTimer = null;
      this.queueMatrixAvatarHydration(client, session, epoch);
    }, delay);
    this.profileAvatarRetryTimer = timer;
    if (
      typeof timer === "object" &&
      timer &&
      "unref" in timer &&
      typeof timer.unref === "function"
    ) {
      timer.unref();
    }
  }

  private resolveProfileAvatar(
    client: MatrixSdkClient,
    mxcUrl: string | undefined,
    signal?: AbortSignal,
  ): Promise<AvatarResolution> {
    throwIfGatewayAborted(signal);
    if (!isMatrixContentUri(mxcUrl)) {
      return Promise.resolve({ materialized: false });
    }
    const cached = this.profileAvatarObjectUrlByMxc.get(mxcUrl);
    if (cached) {
      return Promise.resolve({ url: cached, materialized: true });
    }
    const current = this.profileAvatarResolutionRequests.get(mxcUrl);
    if (current) return awaitGatewayAbortable(current, signal);
    // A query-owned request carries its AbortSignal all the way into fetch.
    // Do not publish it as a shared background promise: superseding that query
    // must not cancel unrelated room-avatar hydration.
    if (signal) return this.loadProfileAvatar(client, mxcUrl, signal);
    const request = this.loadProfileAvatar(client, mxcUrl).finally(() => {
      if (this.profileAvatarResolutionRequests.get(mxcUrl) === request) {
        this.profileAvatarResolutionRequests.delete(mxcUrl);
      }
    });
    this.profileAvatarResolutionRequests.set(mxcUrl, request);
    return request;
  }

  private async loadProfileAvatar(
    client: MatrixSdkClient,
    mxcUrl: string,
    signal?: AbortSignal,
  ): Promise<AvatarResolution> {
    throwIfGatewayAborted(signal);
    const publicThumbnail =
      client.mxcUrlToHttp?.(mxcUrl, 48, 48, "crop", false, true, false) ??
      undefined;
    const token = client.getAccessToken?.() ?? undefined;
    if (
      !publicThumbnail ||
      !token ||
      typeof URL.createObjectURL !== "function"
    ) {
      return { ...(publicThumbnail ? { url: publicThumbnail } : {}), materialized: false };
    }

    const authenticatedThumbnail =
      client.mxcUrlToHttp?.(mxcUrl, 48, 48, "crop", false, true, true) ??
      undefined;
    const authenticatedDownload =
      client.mxcUrlToHttp?.(
        mxcUrl,
        undefined,
        undefined,
        undefined,
        false,
        true,
        true,
      ) ?? undefined;
    const publicDownload =
      client.mxcUrlToHttp?.(
        mxcUrl,
        undefined,
        undefined,
        undefined,
        false,
        true,
        false,
      ) ?? undefined;
    const candidates = [
      authenticatedThumbnail
        ? { url: authenticatedThumbnail, token }
        : undefined,
      { url: publicThumbnail },
      authenticatedDownload ? { url: authenticatedDownload, token } : undefined,
      publicDownload ? { url: publicDownload } : undefined,
    ].filter(
      (
        candidate,
      ): candidate is { readonly url: string; readonly token?: string } =>
        Boolean(candidate?.url),
    );
    const visited = new Set<string>();
    for (const candidate of candidates) {
      const cacheKey = `${candidate.token ? "auth" : "public"}:${candidate.url}`;
      if (visited.has(cacheKey)) continue;
      visited.add(cacheKey);
      const blob = await this.fetchProfileAvatarBlob(
        candidate.url,
        candidate.token,
        signal,
      );
      if (!blob) continue;
      throwIfGatewayAborted(signal);
      const objectUrl = URL.createObjectURL(blob);
      this.profileAvatarObjectUrls.add(objectUrl);
      this.profileAvatarObjectUrlByMxc.set(mxcUrl, objectUrl);
      return { url: objectUrl, materialized: true };
    }
    return { url: publicThumbnail, materialized: false };
  }

  private async fetchProfileAvatarBlob(
    url: string,
    token?: string,
    signal?: AbortSignal,
  ): Promise<Blob | undefined> {
    throwIfGatewayAborted(signal);
    try {
      const response = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        redirect: "follow",
        ...(signal ? { signal } : {}),
      });
      const declaredSize = Number(response.headers.get("content-length"));
      const mimeType = normalizeMimeType(
        response.headers.get("content-type") ?? undefined,
      );
      if (
        !response.ok ||
        !isSafeInlineImage(mimeType) ||
        (Number.isFinite(declaredSize) &&
          declaredSize >
            MatrixSdkGateway.MAX_PROFILE_AVATAR_BYTES)
      ) {
        void response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      const blob = await response.blob();
      throwIfGatewayAborted(signal);
      return blob.size > 0 &&
        blob.size <= MatrixSdkGateway.MAX_PROFILE_AVATAR_BYTES
        ? blob
        : undefined;
    } catch {
      throwIfGatewayAborted(signal);
      return undefined;
    }
  }

  public paginate(roomId: string, limit = 100): Promise<TimelinePage> {
    const current = this.paginationRequests.get(roomId);
    if (current) return current;
    const client = this.requireClient();
    const session = this.requireSession();
    this.eventBridge.beginHistoryBatch(roomId);
    let succeeded = false;
    const request = paginateRoom(
      client,
      session,
      roomId,
      limit,
      this.deduplicator,
    )
      .then((page) => {
        if (this.handle?.client !== client || this._session?.id !== session.id) {
          throw new MatrixGatewayError(
            "history-failed",
            "The conversation changed before older messages finished loading.",
            true,
          );
        }
        succeeded = true;
        return page;
      })
      .finally(() => {
        this.eventBridge.endHistoryBatch(roomId, {
          flush:
            !succeeded &&
            this.handle?.client === client &&
            this._session?.id === session.id,
        });
        if (this.paginationRequests.get(roomId) === request) {
          this.paginationRequests.delete(roomId);
        }
      });
    this.paginationRequests.set(roomId, request);
    return request;
  }

  public async retryDecryption(
    roomId: string,
    eventId?: string,
  ): Promise<void> {
    const client = this.requireClient();
    const session = this.requireSession();
    this.eventBridge.beginHistoryBatch(roomId);
    let emitted = false;
    try {
      const messages = await retryMatrixDecryption(
        client,
        session,
        roomId,
        eventId,
        this.deduplicator,
      );
      if (this.handle?.client !== client || this._session?.id !== session.id) {
        return;
      }
      this.emit({ type: "messages", roomId, messages, mode: "replace" });
      emitted = true;
    } finally {
      this.eventBridge.endHistoryBatch(roomId, { flush: !emitted });
    }
  }

  public async sendMessage(
    request: SendMessageRequest,
  ): Promise<SendMessageResult> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    return sendMatrixMessage(
      client,
      request,
      request.transactionId ?? createTransactionId(),
    );
  }

  public async retryMessage(
    request: RetryMessageRequest,
  ): Promise<SendMessageResult> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    return sendMatrixMessage(
      client,
      request,
      request.transactionId,
    );
  }

  public async editMessage(
    request: Parameters<MatrixGateway["editMessage"]>[0],
  ): ReturnType<MatrixGateway["editMessage"]> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    return editMatrixMessage(
      client,
      request,
      request.transactionId ?? createTransactionId(),
    );
  }

  public async redactMessage(
    request: Parameters<MatrixGateway["redactMessage"]>[0],
  ): ReturnType<MatrixGateway["redactMessage"]> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    return redactMatrixEvent(
      client,
      request,
      request.transactionId ?? createTransactionId(),
    );
  }

  public canModerateMessage(roomId: string, eventId: string): boolean {
    const client = this.handle?.client as unknown as MatrixClient | undefined;
    const userId = this._session?.userId;
    const room = client?.getRoom(roomId);
    const event = room?.findEventById(eventId);
    return Boolean(event && userId && room?.getMyMembership?.() === "join" &&
      room.currentState?.maySendRedactionForEvent?.(event, userId));
  }

  public readRoomModeration(roomId: string) {
    return readRoomModeration(this.requireClient() as unknown as MatrixClient, roomId);
  }

  public readRoomMemberModeration(roomId: string, userId: string) {
    return readRoomMemberModeration(this.requireClient() as unknown as MatrixClient, roomId, userId);
  }

  public async moderateRoom(roomId: string, action: RoomModerationAction): Promise<void> {
    const client = this.requireClient();
    const previous = this.roomModerationRequests.get(roomId);
    const request = (previous?.catch(() => undefined) ?? Promise.resolve()).then(() => {
      if (client !== this.requireClient()) throw new Error("Your Matrix session changed.");
      return moderateRoom(client as unknown as MatrixClient, roomId, action);
    });
    this.roomModerationRequests.set(roomId, request);
    try {
      await request;
    } finally {
      if (this.roomModerationRequests.get(roomId) === request) this.roomModerationRequests.delete(roomId);
    }
  }

  public async sendReaction(
    request: Parameters<MatrixGateway["sendReaction"]>[0],
  ): ReturnType<MatrixGateway["sendReaction"]> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    return sendMatrixReaction(
      client,
      request,
      request.transactionId ?? createTransactionId(),
    );
  }

  public async sendAttachment(
    request: Parameters<MatrixGateway["sendAttachment"]>[0],
  ): ReturnType<MatrixGateway["sendAttachment"]> {
    const client = this.requireClient();
    this.assertDirectRoomNotBlocked(client, request.roomId);
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const abortController = request.abortController ?? new AbortController();
    const roomUploads =
      this.activeAttachmentUploads.get(request.roomId) ??
      new Set<AbortController>();
    roomUploads.add(abortController);
    this.activeAttachmentUploads.set(request.roomId, roomUploads);
    try {
      return await sendMatrixAttachment(
        client,
        { ...request, abortController },
        request.transactionId ?? createTransactionId(),
        () => {
          this.assertOperationCurrent(
            client,
            session,
            epoch,
            abortController.signal,
          );
          this.assertDirectRoomNotBlocked(client, request.roomId);
        },
      );
    } finally {
      roomUploads.delete(abortController);
      if (roomUploads.size === 0) {
        this.activeAttachmentUploads.delete(request.roomId);
      }
    }
  }

  public async downloadAttachment(
    request: Parameters<MatrixGateway["downloadAttachment"]>[0],
  ): ReturnType<MatrixGateway["downloadAttachment"]> {
    return downloadMatrixAttachment(this.requireClient(), request);
  }

  /** Only expand a lazy roster after the user explicitly starts a mention. */
  public async getMentionCandidates(roomId: string) {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const room = client.getRoom(roomId);
    if (!room || room.getMyMembership?.() !== "join") return [];
    if (!room.membersLoaded?.() && this._connectionState.status === "connected") {
      await room.loadMembersIfNeeded?.().catch(() => undefined);
    }
    if (!this.isCurrent(client, session, epoch) || client.getRoom(roomId) !== room) return [];
    return (room.getJoinedMembers?.() ?? room.getMembers?.() ?? [])
      .filter(({ userId, membership }) =>
        userId !== session.userId && !this.ignoredUserIds.has(userId) &&
        (membership === undefined || membership === "join"))
      .map(({ userId, name, rawDisplayName }) => ({ userId, displayName: name ?? rawDisplayName }));
  }

  public async searchUsers(
    query: string,
    limit?: number,
    signal?: AbortSignal,
  ): ReturnType<MatrixGateway["searchUsers"]> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const results = await searchMatrixUsers(client, query, limit, signal);
    this.assertOperationCurrent(client, session, epoch, signal);
    const hydrated: Array<(typeof results)[number]> = [];
    for (
      let index = 0;
      index < results.length;
      index += MatrixSdkGateway.PROFILE_AVATAR_HYDRATION_CONCURRENCY
    ) {
      this.assertOperationCurrent(client, session, epoch, signal);
      const page = await Promise.all(
        results
          .slice(
            index,
            index + MatrixSdkGateway.PROFILE_AVATAR_HYDRATION_CONCURRENCY,
          )
          .map(async ({ avatarMxcUrl, ...result }) => {
            const resolved = await this.resolveProfileAvatar(
              client,
              avatarMxcUrl,
              signal,
            );
            return resolved.url
              ? { ...result, avatarUrl: resolved.url }
              : result;
          }),
      );
      this.assertOperationCurrent(client, session, epoch, signal);
      hydrated.push(...page);
    }
    return hydrated;
  }

  public async searchRoomEvents(
    request: Parameters<MatrixGateway["searchRoomEvents"]>[0],
  ): ReturnType<MatrixGateway["searchRoomEvents"]> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const page = await searchMatrixRoomEvents(client, session, request);
    this.assertOperationCurrent(client, session, epoch, request.signal);
    return page;
  }

  public async scanRoomHistoryPage(
    request: Parameters<MatrixGateway["scanRoomHistoryPage"]>[0],
  ): ReturnType<MatrixGateway["scanRoomHistoryPage"]> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const page = await scanMatrixRoomHistoryPage(client, session, request);
    this.assertOperationCurrent(client, session, epoch, request.signal);
    return page;
  }

  public async loadEventContext(
    request: Parameters<MatrixGateway["loadEventContext"]>[0],
  ): ReturnType<MatrixGateway["loadEventContext"]> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const page = await loadMatrixEventContext(client, session, request);
    this.assertOperationCurrent(client, session, epoch, request.signal);
    return page;
  }

  public async searchPublicRooms(
    request: Parameters<MatrixGateway["searchPublicRooms"]>[0],
  ): ReturnType<MatrixGateway["searchPublicRooms"]> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const page = await searchMatrixPublicRooms(client, request);
    this.assertOperationCurrent(client, session, epoch, request.signal);
    return { ...page, rooms: page.rooms.filter(({ roomId }) => !this.isNonChatRoom(roomId)) };
  }

  public async createConversation(
    request: Parameters<MatrixGateway["createConversation"]>[0],
  ): ReturnType<MatrixGateway["createConversation"]> {
    return createMatrixConversation(this.requireClient(), request);
  }

  public async inviteUser(roomId: string, userId: string): Promise<void> {
    await inviteMatrixUser(this.requireClient(), roomId, userId);
  }

  public async joinRoom(address: string): Promise<string> {
    const client = this.requireClient();
    const session = this.requireSession();
    const epoch = this.operationEpoch;
    const roomId = await joinMatrixRoom(client, address);
    this.assertOperationCurrent(client, session, epoch);
    return roomId;
  }

  public async leaveRoom(roomId: string): Promise<void> {
    await updateMatrixInvitation(this.requireClient(), roomId, false);
  }

  public async acceptInvitation(roomId: string): Promise<void> {
    await updateMatrixInvitation(this.requireClient(), roomId, true);
  }

  public async declineInvitation(roomId: string): Promise<void> {
    await updateMatrixInvitation(this.requireClient(), roomId, false);
  }

  public async setRoomMuted(roomId: string, muted: boolean): Promise<void> {
    await setMatrixRoomMuted(this.requireClient(), roomId, muted);
  }

  public async inspectEncryptionTrust() {
    return this.requireTrustService().inspect();
  }

  public async verifyCurrentDevice(presentSas: PresentVerificationSas) {
    if (this.verificationPresenter) {
      throw new MatrixGatewayError(
        "verification-failed",
        "Another verification is already in progress.",
        true,
      );
    }
    this.verificationPresenter = presentSas;
    try {
      return await this.requireTrustService().verifyCurrentDevice();
    } finally {
      this.verificationPresenter = null;
    }
  }

  public async setupSecureRecovery(
    presentGeneratedRecoveryKey: Parameters<
      MatrixGateway["setupSecureRecovery"]
    >[0],
    requestAccountPassword?: RequestAccountPassword,
    decryptionPassword?: string,
  ) {
    return this.requireTrustService().setupSecureRecovery({
      presentGeneratedRecoveryKey,
      requestAccountPassword,
      decryptionPassword,
    });
  }

  public async checkRecoveryCredential(kind: "recovery-key" | "passphrase", credential: string): Promise<void> {
    const client = this.requireClient() as unknown as MatrixClient;
    const broker = this.handle?.secretStorage;
    const key = await client.secretStorage.getKey();
    if (!broker || !key || !key[1].iv || !key[1].mac || this.handle?.secretStorage !== broker) {
      throw new Error("The homeserver does not provide a recovery key check.");
    }
    const [keyId, description] = key;
    await broker.withCredential(kind, credential, async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        { keys: { [keyId]: { ...description } } }, "m.megolm_backup.v1",
      );
      if (!selected) throw new Error("The recovery credential could not be checked.");
      selected[1].fill(0);
    }, keyId);
  }

  public async recoverSecureHistory(
    withRecoveryCredential: Parameters<MatrixGateway["recoverSecureHistory"]>[0],
    activeRoomId?: string,
  ) {
    const client = this.requireClient();
    const session = this.requireSession();
    const state = await this.requireTrustService().recoverSecureHistory({
      withRecoveryCredential,
    });
    if (!state.issue && state.assessment.keyBackup === "ready" &&
        this.handle?.client === client && this._session?.id === session.id) {
      const rooms = new Set(client.getRooms().map(({ roomId }) => roomId));
      const roomIds = activeRoomId && rooms.delete(activeRoomId) ? [activeRoomId, ...rooms] : [...rooms];
      // New keys are usable now. Do not keep Settings waiting for every room.
      void this.retryLoadedDecryptionAfterRecovery(client, session, roomIds).catch(() => undefined);
    }
    return state;
  }

  public interruptEncryptionTrust(): boolean {
    return this.trustService?.interrupt() ?? false;
  }

  public async sendReadReceipt(roomId: string, eventId: string, privateReceipt = false): Promise<void> {
    const client = this.requireClient();
    await sendMatrixReadReceipt(
      client,
      roomId,
      eventId,
      privateReceipt || this.roomContainsIgnoredParticipant(client, roomId),
    );
  }

  public async sendTyping(roomId: string, isTyping: boolean): Promise<void> {
    const client = this.requireClient();
    if (isTyping && this.roomContainsIgnoredParticipant(client, roomId)) return;
    await sendMatrixTyping(client, roomId, isTyping);
  }

  public startDirectCall(roomId: string, video: boolean): Promise<void> {
    return this.calls.start(roomId, video);
  }

  public controlCall(command: CallCommand): Promise<void> {
    return this.calls.control(command);
  }

  private canCallInRoom(roomId: string): boolean {
    const client = this.handle?.client;
    const room = client?.getRoom(roomId);
    if (!this.started || !client || room?.getMyMembership?.() !== "join" || room.getJoinedMemberCount?.() !== 2) return false;
    try {
      this.assertDirectRoomNotBlocked(client, roomId);
      return true;
    } catch {
      return false;
    }
  }

  public async logout(
    options: { clearLocalData?: boolean } = {},
  ): Promise<void> {
    const handle = this.handle;
    if (!handle) return;
    this.calls.detach();
    let serverError: MatrixGatewayError | undefined;
    this.eventBridge.detach();
    if (!this.started && this.trustService?.getState().activeOperation === "inspect") {
      // A sign-out from the cached shell can race the SDK's initial backup
      // check. Join that request before stopClient frees the Rust machine.
      await handle.client.getCrypto?.()?.getKeyBackupInfo().catch(() => undefined);
    }
    this.disposeEncryptionTrust();
    this.started = false;
    try {
      if (handle.revokeOAuth) {
        handle.client.stopClient();
        await handle.revokeOAuth();
      } else if (handle.client.logout) await handle.client.logout(true);
      else handle.client.stopClient();
    } catch (error) {
      serverError = mapOperationError(error, "logout-failed");
      handle.client.stopClient();
    }

    let storageError: MatrixGatewayError | undefined;
    if (options.clearLocalData !== false && handle.client.clearStores) {
      try {
        await handle.client.clearStores({
          cryptoDatabasePrefix: handle.storageNamespace,
        });
      } catch (error) {
        storageError = mapOperationError(error, "local-storage-failed");
      }
    }
    await this.releaseCryptoStoreLease();
    this.resetState();
    if (storageError) throw storageError;
    if (serverError) throw serverError;
  }

  public async clearSession(): Promise<void> {
    const handle = this.handle;
    if (!handle) {
      this.resetState();
      return;
    }
    this.eventBridge.detach();
    handle.client.stopClient();
    let storageError: MatrixGatewayError | undefined;
    try {
      await handle.client.clearStores?.({
        cryptoDatabasePrefix: handle.storageNamespace,
      });
    } catch (error) {
      storageError = mapOperationError(error, "local-storage-failed");
    }
    await this.releaseCryptoStoreLease();
    this.resetState();
    if (storageError) throw storageError;
  }

  private async activateSession(session: MatrixSession): Promise<void> {
    let updatedSession = session;
    let active = false;
    const next = await this.factory.create({
      baseUrl: session.serverUrl,
      session: {
        accessToken: session.accessToken,
        userId: session.userId,
        deviceId: session.deviceId,
        ...(session.oauth ? {
          oauth: session.oauth,
          onRefresh: async (tokens) => {
            updatedSession = {
              ...updatedSession,
              accessToken: tokens.accessToken,
              oauth: { ...updatedSession.oauth!, refreshToken: tokens.refreshToken ?? updatedSession.oauth!.refreshToken },
              expiresAt: tokens.expiry?.getTime(),
              lastUsedAt: this.now(),
            };
            if (!active || this.handle === next) {
              if (active) this._session = updatedSession;
              await this.onSessionRefresh?.(updatedSession);
            }
          },
        } : {}),
      },
    });
    try {
      if (!next.client.whoami) {
        throw new MatrixGatewayError(
          "invalid-session",
          "The saved session could not be validated.",
          false,
        );
      }
      const identity = await next.client.whoami();
      if (
        identity.user_id !== session.userId ||
        (identity.device_id !== undefined && identity.device_id !== session.deviceId)
      ) {
        throw new MatrixGatewayError(
          "invalid-session",
          "The saved session belongs to a different account or device.",
          false,
        );
      }
    } catch (error) {
      next.client.stopClient();
      if (isExpiredSessionError(error)) {
        try {
          await next.client.clearStores?.({
            cryptoDatabasePrefix: next.storageNamespace,
          });
        } catch {
          // The authentication error remains the actionable result.
        }
      }
      throw error;
    }

    await this.releaseCurrentClient();
    this.handle = next;
    this._session = updatedSession;
    active = true;
    this.ignoredUserIds = new Set(
      serverIgnoredUserIdsForClient(next.client),
    );
    setIgnoredUserIdsForClient(next.client, this.ignoredUserIds);
    try {
      this._cryptoState = await this.initializeCrypto(next);
    } catch (error) {
      next.client.stopClient();
      this.handle = null;
      this._session = null;
      this._cryptoState = "unsupported";
      await this.releaseCryptoStoreLease();
      throw error;
    }
    this.emit({ type: "crypto", state: this._cryptoState });
    this.initializeEncryptionTrust(next, session);
    this.transition("idle", 0);
  }

  private initializeEncryptionTrust(
    handle: MatrixClientHandle,
    session: MatrixSession,
  ): void {
    this.disposeEncryptionTrust();
    if (this._cryptoState !== "ready" || !handle.client.getCrypto?.()) return;
    const adapter = new MatrixEncryptionTrustAdapter(
      handle,
      session,
      async (sas) =>
        this.verificationPresenter
          ? this.verificationPresenter(sas)
          : "cancel",
      () => this.takeIncomingVerificationRequest(session),
    );
    const service = new EncryptionTrustService(adapter, { now: this.now });
    this.unsubscribeTrust = service.subscribe((state) =>
      this.emit({ type: "encryption-trust", state }),
    );
    this.trustService = service;
    void service.inspect();
  }

  private async retryLoadedDecryptionAfterRecovery(
    client: MatrixSdkClient,
    session: MatrixSession,
    roomIds: readonly string[],
  ): Promise<void> {
    // Process rooms sequentially so each room's bounded worker pool remains a
    // global bound instead of multiplying by the number of joined rooms.
    for (const roomId of roomIds) {
      if (this.handle?.client !== client || this._session?.id !== session.id) {
        return;
      }
      const room = client.getRoom(roomId);
      if (!room?.getLiveTimeline().getEvents().some((event) =>
        (event.isEncrypted?.() || event.getWireType?.() === "m.room.encrypted") &&
        (event.isDecryptionFailure?.() || !event.getClearContent?.()) &&
        !this.ignoredUserIds.has(event.getSender() ?? ""),
      )) continue;
      const conversation = normalizeMatrixRoom(room, client, session.serverUrl, session.userId);
      if (isBlockedDirectConversation(conversation)) continue;

      // Batch only the room being refreshed. Other rooms keep receiving live updates.
      this.eventBridge.beginHistoryBatch(roomId);
      let emitted = false;
      try {
        const messages = await retryMatrixDecryption(client, session, roomId, undefined, this.deduplicator);
        if (this.handle?.client !== client || this._session?.id !== session.id) return;
        this.emit({ type: "messages", roomId, messages, mode: "replace" });
        emitted = true;
      } catch {
        // A room can disappear during recovery. The backup is still unlocked.
      } finally {
        this.eventBridge.endHistoryBatch(roomId, { flush: !emitted && this.handle?.client === client });
      }
    }
  }

  private async refreshRoomEncryptionBeliefs(
    client: MatrixSdkClient,
  ): Promise<void> {
    const rooms = client.getRooms();
    if (rooms.length === 0) return;
    let cursor = 0;
    const inspectNext = async (): Promise<void> => {
      while (cursor < rooms.length) {
        const room = rooms[cursor++];
        if (!room || this.handle?.client !== client) return;
        if (this.roomHasEncryptionEvidence(room)) {
          this.markRoomEncrypted(room.roomId);
          continue;
        }
        if (this.encryptedRoomIds.has(room.roomId)) continue;
        const crypto =
          this._cryptoState === "ready" ? client.getCrypto?.() : undefined;
        if (!crypto) {
          this.confirmedUnencryptedRoomIds.delete(room.roomId);
          continue;
        }
        try {
          const cryptoEncrypted = await crypto.isEncryptionEnabledInRoom(
            room.roomId,
          );
          if (this.handle?.client !== client) return;
          if (cryptoEncrypted || this.roomHasEncryptionEvidence(room)) {
            this.markRoomEncrypted(room.roomId);
          } else {
            this.confirmedUnencryptedRoomIds.add(room.roomId);
          }
        } catch {
          // Unknown is deliberately fail-closed for Delima's plaintext cache.
          this.confirmedUnencryptedRoomIds.delete(room.roomId);
        }
      }
    };
    const concurrency = Math.min(8, rooms.length);
    await Promise.all(
      Array.from({ length: concurrency }, () => inspectNext()),
    );
  }

  private roomHasEncryptionEvidence(
    room: MatrixSdkRoom,
  ): boolean {
    return (
      room.hasEncryptionStateEvent?.() === true ||
      room
        .getLiveTimeline()
        .getEvents()
        .some(
          (event) =>
            event.isEncrypted?.() === true ||
            event.getWireType?.() === "m.room.encrypted",
        )
    );
  }

  private markRoomEncrypted(roomId: string): void {
    this.encryptedRoomIds.add(roomId);
    this.confirmedUnencryptedRoomIds.delete(roomId);
  }

  private withRoomEncryptionBelief(
    conversation: Conversation,
  ): Conversation {
    if (
      conversation.isEncrypted ||
      conversation.encryptionState === "encrypted"
    ) {
      this.markRoomEncrypted(conversation.id);
    }
    if (this.encryptedRoomIds.has(conversation.id)) {
      return {
        ...conversation,
        isEncrypted: true,
        encryptionState: "encrypted",
      };
    }
    if (this.confirmedUnencryptedRoomIds.has(conversation.id)) {
      return {
        ...conversation,
        isEncrypted: false,
        encryptionState: "unencrypted",
      };
    }
    return {
      ...conversation,
      isEncrypted: false,
      encryptionState: "unknown",
    };
  }

  private startSummaryHydration(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
  ): Promise<void> {
    let continuationRequestsRemaining =
      MatrixSdkGateway.SUMMARY_MAX_CONTINUATION_REQUESTS;
    const takeNextRoomId = (): string | undefined => {
      const roomId = this.pendingSummaryRoomIds.values().next().value as
        | string
        | undefined;
      if (roomId) this.pendingSummaryRoomIds.delete(roomId);
      return roomId;
    };
    const takeContinuationRequest = (): boolean => {
      if (continuationRequestsRemaining <= 0) return false;
      continuationRequestsRemaining -= 1;
      return true;
    };
    const hydrateNext = async (): Promise<void> => {
      while (this.isCurrent(client, session, epoch)) {
        const roomId = takeNextRoomId();
        if (!roomId) return;
        this.attemptedSummaryRoomIds.add(roomId);
        await this.hydrateConversationSummary(
          client,
          session,
          roomId,
          epoch,
          takeContinuationRequest,
        );
      }
    };
    const workerCount = Math.min(
      MatrixSdkGateway.SUMMARY_HYDRATION_CONCURRENCY,
      this.pendingSummaryRoomIds.size,
    );
    const request = Promise.all(
      Array.from({ length: workerCount }, () => hydrateNext()),
    )
      .then(() => undefined)
      .finally(() => {
        if (this.summaryHydrationRequest !== request) return;
        this.summaryHydrationRequest = null;
        // A second authoritative snapshot can add work while the workers wind down.
        if (
          this.pendingSummaryRoomIds.size > 0 &&
          this.isCurrent(client, session, epoch)
        ) {
          void this.startSummaryHydration(client, session, epoch);
        }
      });
    this.summaryHydrationRequest = request;
    return request;
  }

  private async hydrateConversationSummary(
    client: MatrixSdkClient,
    session: MatrixSession,
    roomId: string,
    epoch: number,
    takeContinuationRequest: () => boolean,
  ): Promise<void> {
    try {
      let room = client.getRoom(roomId);
      const seenTokens = new Set<string>();
      for (
        let pageIndex = 0;
        pageIndex < MatrixSdkGateway.SUMMARY_MAX_PAGES_PER_ROOM && room;
        pageIndex += 1
      ) {
        if (!this.isCurrent(client, session, epoch)) return;
        const current = normalizeMatrixRoom(
          room,
          client,
          session.serverUrl,
          session.userId,
        );
        if (current.lastActivityAt !== undefined) {
          this.emit({
            type: "conversation",
            conversation: current,
            coalesce: true,
          });
          return;
        }

        const timeline = room.getLiveTimeline();
        const beforeCount = timeline.getEvents().length;
        const beforeToken = timeline.getPaginationToken?.("b");
        if (beforeToken === null) {
          // An explicit null back-token is the SDK's authoritative beginning.
          this.emit({
            type: "conversation",
            conversation: current,
            coalesce: true,
          });
          return;
        }
        if (beforeToken !== undefined) {
          if (seenTokens.has(beforeToken)) return;
          seenTokens.add(beforeToken);
        }
        if (pageIndex > 0 && !takeContinuationRequest()) return;
        const page = await this.paginate(
          roomId,
          MatrixSdkGateway.SUMMARY_PAGE_SIZE,
        );
        if (!this.isCurrent(client, session, epoch)) return;
        room = client.getRoom(roomId);
        if (!room) return;
        const refreshed = normalizeMatrixRoom(
          room,
          client,
          session.serverUrl,
          session.userId,
        );
        if (refreshed.lastActivityAt !== undefined || !page.hasMore) {
          this.emit({
            type: "conversation",
            conversation: refreshed,
            coalesce: true,
          });
          return;
        }

        const refreshedTimeline = room.getLiveTimeline();
        const afterCount = refreshedTimeline.getEvents().length;
        const afterToken = refreshedTimeline.getPaginationToken?.("b");
        if (afterToken !== null && afterToken !== undefined) {
          if (seenTokens.has(afterToken)) return;
        }
        if (afterCount === beforeCount && afterToken === beforeToken) {
          // A broken homeserver must not trap the hydration workers in a loop.
          return;
        }
      }
    } catch {
      // Summary repair is best effort. Cached recency stays visible and the
      // normal sync loop can retry on its next authoritative snapshot.
    }
  }

  private emitRoomConversation(
    client: MatrixSdkClient,
    session: MatrixSession,
    room: MatrixSdkRoom,
    coalesce = false,
  ): void {
    this.emit({
      type: "conversation",
      conversation: normalizeMatrixRoom(
        room,
        client,
        session.serverUrl,
        session.userId,
      ),
      ...(coalesce ? { coalesce: true } : {}),
    });
  }

  private roomContainsIgnoredParticipant(
    client: MatrixSdkClient,
    roomId: string,
  ): boolean {
    if (this.ignoredUserIds.size === 0) return false;
    const room = client.getRoom(roomId);
    const currentUserId = this._session?.userId;
    if (!room || !currentUserId) return false;
    for (const userId of this.ignoredUserIds) {
      try {
        const member = room.getMember?.(userId);
        if (
          member &&
          (member.membership === undefined ||
            member.membership === "join" ||
            member.membership === "invite")
        ) {
          return true;
        }
      } catch {
        // Continue with the direct-room mapping below.
      }
    }
    const directUserId = this.directUserIdFromAccountData(client, roomId);
    if (
      directUserId &&
        directUserId !== currentUserId &&
        this.ignoredUserIds.has(directUserId)
    ) {
      return true;
    }
    if (
      room
        .getLiveTimeline()
        .getEvents()
        .some((event) => this.ignoredUserIds.has(event.getSender() ?? ""))
    ) {
      return true;
    }
    // Lazy member loading can make a blocked participant temporarily absent
    // from getMember(). Until the SDK confirms the roster is complete, fail
    // closed: suppress typing and use a private receipt in this room.
    return room.membersLoaded?.() !== true;
  }

  private assertDirectRoomNotBlocked(
    client: MatrixSdkClient,
    roomId: string,
  ): void {
    const room = client.getRoom(roomId);
    const session = this._session;
    if (!room || !session) return;
    const conversation = normalizeMatrixRoom(
      room,
      client,
      session.serverUrl,
      session.userId,
    );
    if (!isDirectConversationPrivacyRestricted(conversation)) return;
    throw new MatrixGatewayError(
      "privacy-blocked",
      conversation.blockedMembershipUnknown
        ? "Delima is still checking this conversation against your blocked list."
        : "Unblock this person before sending them a message.",
      true,
    );
  }

  private applyIgnoredUsers(
    client: MatrixSdkClient,
    session: MatrixSession,
    userIds: ReadonlySet<string>,
    source: "cache" | "sync" | "local",
    forceEmit = false,
  ): void {
    if (this.handle?.client !== client || this._session?.id !== session.id) {
      return;
    }
    const next = new Set(userIds);
    next.delete(session.userId);
    const previous = this.ignoredUserIds;
    const changed =
      next.size !== previous.size ||
      [...next].some((userId) => !previous.has(userId));
    if (!changed && !forceEmit) return;
    this.ignoredUserIds = next;
    setIgnoredUserIdsForClient(client, next);
    if (changed) this.calls.endIfRestricted();
    this.abortBlockedDirectAttachments(client, session);
    const affectedUserIds = new Set([...previous, ...next]);
    this.clearProfileAvatarsForUsers(affectedUserIds);
    this.emit({
      type: "ignored-users",
      userIds: [...next].sort(),
      source,
    });
    if (this.started) this.publishAccountPresence(client, changed);
    // Startup still publishes the account privacy state, but re-projecting
    // every room when the list did not change creates duplicate timeline
    // events and needless work.
    if (!changed) return;
    if (!this.started) return;
    const affectedRooms = client
      .getRooms()
      .filter((room) =>
        this.roomIntersectsUsers(client, room, affectedUserIds),
      );
    for (const room of affectedRooms) {
      const conversation = normalizeMatrixRoom(
        room,
        client,
        session.serverUrl,
        session.userId,
      );
      if (conversation.blockedInvite) {
        this.emit({ type: "conversation-removed", roomId: room.roomId });
        continue;
      }
      this.emit({
        type: "conversation",
        conversation,
        coalesce: true,
      });
      this.emit({
        type: "messages",
        roomId: room.roomId,
        messages: timelineForRoom(
          client,
          session,
          room.roomId,
          this.deduplicator,
        ),
        mode: "replace",
      });
    }
    this.queueMatrixAvatarHydration(
      client,
      session,
      this.operationEpoch,
      affectedRooms,
      true,
    );
  }

  private async fetchServerIgnoredUserIds(
    client: MatrixSdkClient,
  ): Promise<ReadonlySet<string>> {
    if (!client.getAccountDataFromServer) {
      return serverIgnoredUserIdsForClient(client);
    }
    const content = await client.getAccountDataFromServer(
      "m.ignored_user_list",
    );
    const ignoredUsers = content?.ignored_users;
    return normalizeBlockedUserIds(
      ignoredUsers && typeof ignoredUsers === "object"
        ? Object.keys(ignoredUsers)
        : [],
    );
  }

  private abortBlockedDirectAttachments(
    client: MatrixSdkClient,
    session: MatrixSession,
  ): void {
    for (const [roomId, controllers] of this.activeAttachmentUploads) {
      const room = client.getRoom(roomId);
      if (!room) continue;
      const conversation = normalizeMatrixRoom(
        room,
        client,
        session.serverUrl,
        session.userId,
      );
      if (!isDirectConversationPrivacyRestricted(conversation)) continue;
      controllers.forEach((controller) => controller.abort());
    }
  }

  private abortAllAttachmentUploads(): void {
    for (const controllers of this.activeAttachmentUploads.values()) {
      controllers.forEach((controller) => controller.abort());
    }
    this.activeAttachmentUploads.clear();
  }

  private roomIntersectsUsers(
    client: MatrixSdkClient,
    room: MatrixSdkRoom,
    userIds: ReadonlySet<string>,
  ): boolean {
    if (userIds.size === 0) return false;
    const directUserId = this.directUserIdFromAccountData(client, room.roomId);
    if (directUserId && userIds.has(directUserId)) return true;
    for (const userId of userIds) {
      try {
        if (room.getMember?.(userId)) return true;
      } catch {
        // Fall through to the already-loaded event window.
      }
    }
    return room
      .getLiveTimeline()
      .getEvents()
      .some((event) => userIds.has(event.getSender() ?? ""));
  }

  private clearProfileAvatarsForUsers(userIds: ReadonlySet<string>): void {
    for (const userId of userIds) {
      const mxcUrl = this.resolvedProfileAvatarMxcByUser.get(userId);
      this.resolvedProfileAvatarMxcByUser.delete(userId);
      this.attemptedProfileAvatarUserIds.delete(userId);
      this.pendingProfileAvatarUserIds.delete(userId);
      this.profileAvatarRoomIdsByUser.delete(userId);
      this.avatarRetryAfter.delete(`user:${userId}`);
      this.avatarRetryCounts.delete(`user:${userId}`);
      if (
        !mxcUrl ||
        [...this.resolvedProfileAvatarMxcByUser.values()].includes(mxcUrl)
      ) {
        continue;
      }
      const objectUrl = this.profileAvatarObjectUrlByMxc.get(mxcUrl);
      if (!objectUrl) continue;
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // The browser may already have released this local URL.
      }
      this.profileAvatarObjectUrlByMxc.delete(mxcUrl);
      this.profileAvatarObjectUrls.delete(objectUrl);
    }
  }

  private isCurrent(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
  ): boolean {
    return (
      this.started &&
      this.operationEpoch === epoch &&
      this.handle?.client === client &&
      this._session?.id === session.id
    );
  }

  private assertOperationCurrent(
    client: MatrixSdkClient,
    session: MatrixSession,
    epoch: number,
    signal?: AbortSignal,
  ): void {
    if (signal?.aborted) {
      throw (
        (signal.reason instanceof Error ? signal.reason : undefined) ??
        new DOMException("The operation was cancelled.", "AbortError")
      );
    }
    if (
      this.operationEpoch !== epoch ||
      this.handle?.client !== client ||
      this._session?.id !== session.id
    ) {
      throw new DOMException(
        "The session changed before the operation completed.",
        "AbortError",
      );
    }
  }

  private beginOperationRun(): number {
    this.operationEpoch += 1;
    this.roomTypeRequest = undefined;
    this.attemptedRoomTypeIds.clear();
    this.discoveredSpaceIds.clear();
    this.summaryHydrationRequest = null;
    this.pendingSummaryRoomIds.clear();
    this.attemptedSummaryRoomIds.clear();
    this.memberHydrationRequests.clear();
    this.attemptedProfileAvatarUserIds.clear();
    this.pendingProfileAvatarUserIds.clear();
    this.profileAvatarRoomIdsByUser.clear();
    this.attemptedRoomAvatarRoomIds.clear();
    this.pendingRoomAvatarRoomIds.clear();
    this.resolvedProfileAvatarMxcByUser.clear();
    this.resolvedRoomAvatarMxcByRoom.clear();
    this.avatarRetryAfter.clear();
    this.avatarRetryCounts.clear();
    this.profileAvatarResolutionRequests.clear();
    if (this.profileAvatarRetryTimer) {
      clearTimeout(this.profileAvatarRetryTimer);
      this.profileAvatarRetryTimer = null;
    }
    this.profileAvatarHydrationRequest = null;
    return this.operationEpoch;
  }

  private invalidateRunningOperations(): void {
    this.operationEpoch += 1;
    this.roomTypeRequest = undefined;
    this.attemptedRoomTypeIds.clear();
    this.discoveredSpaceIds.clear();
    this.summaryHydrationRequest = null;
    this.pendingSummaryRoomIds.clear();
    this.attemptedSummaryRoomIds.clear();
    this.memberHydrationRequests.clear();
    this.attemptedProfileAvatarUserIds.clear();
    this.pendingProfileAvatarUserIds.clear();
    this.profileAvatarRoomIdsByUser.clear();
    this.attemptedRoomAvatarRoomIds.clear();
    this.pendingRoomAvatarRoomIds.clear();
    this.resolvedProfileAvatarMxcByUser.clear();
    this.resolvedRoomAvatarMxcByRoom.clear();
    this.avatarRetryAfter.clear();
    this.avatarRetryCounts.clear();
    this.profileAvatarResolutionRequests.clear();
    if (this.profileAvatarRetryTimer) {
      clearTimeout(this.profileAvatarRetryTimer);
      this.profileAvatarRetryTimer = null;
    }
    this.profileAvatarHydrationRequest = null;
  }

  private disposeEncryptionTrust(): void {
    if (this.trustInspectionTimer) {
      clearTimeout(this.trustInspectionTimer);
      this.trustInspectionTimer = null;
    }
    this.unsubscribeTrust?.();
    this.unsubscribeTrust = null;
    this.trustService?.dispose();
    this.trustService = null;
    this.verificationPresenter = null;
    this.clearPendingVerificationRequest();
  }

  private rememberIncomingVerificationRequest(
    request: MatrixSdkVerificationRequest,
  ): void {
    if (
      request.otherUserId !== this._session?.userId ||
      !request.pending ||
      request.phase === 5 ||
      request.phase === 6
    ) {
      if (request === this.pendingVerificationRequest) {
        this.clearPendingVerificationRequest(request);
      }
      return;
    }
    const current = this.pendingVerificationRequest;
    if (current?.pending && current.phase !== 5 && current.phase !== 6) return;
    if (current) this.clearPendingVerificationRequest(current);

    const onChange = (): void => {
      if (this.pendingVerificationRequest !== request) {
        request.off("change", onChange);
        return;
      }
      if (!request.pending || request.phase === 5 || request.phase === 6) {
        this.clearPendingVerificationRequest(request);
      }
    };
    this.pendingVerificationRequest = request;
    this.pendingVerificationRequestChangeListener = onChange;
    request.on("change", onChange);
    this.emit({
      type: "incoming-device-verification",
      request: request.otherDeviceId
        ? { deviceId: request.otherDeviceId }
        : {},
    });
  }

  private takeIncomingVerificationRequest(
    session: MatrixSession,
  ): MatrixSdkVerificationRequest | undefined {
    const request = this.pendingVerificationRequest;
    if (
      !request?.pending ||
      request.otherUserId !== session.userId ||
      request.phase === 5 ||
      request.phase === 6
    ) {
      if (request) this.clearPendingVerificationRequest(request);
      return undefined;
    }
    this.clearPendingVerificationRequest(request);
    return request;
  }

  private clearPendingVerificationRequest(
    expected?: MatrixSdkVerificationRequest,
  ): void {
    const request = this.pendingVerificationRequest;
    if (!request || (expected && request !== expected)) return;
    const onChange = this.pendingVerificationRequestChangeListener;
    this.pendingVerificationRequest = null;
    this.pendingVerificationRequestChangeListener = null;
    if (onChange) request.off("change", onChange);
    this.emit({ type: "incoming-device-verification", request: null });
  }

  private scheduleTrustInspection(): void {
    if (this.trustInspectionTimer || !this.trustService) return;
    this.trustInspectionTimer = setTimeout(() => {
      this.trustInspectionTimer = null;
      const service = this.trustService;
      if (service?.getState().activeOperation === "inspect") {
        this.scheduleTrustInspection();
        return;
      }
      if (!service || service.getState().activeOperation) return;
      void service.inspect();
    }, 120);
  }

  private async initializeCrypto(handle: MatrixClientHandle): Promise<CryptoState> {
    if (!handle.client.initRustCrypto) return "unsupported";
    this.cryptoStoreLease = await acquireMatrixCryptoStoreLease(
      handle.storageNamespace,
    );
    try {
      await handle.client.initRustCrypto({
        useIndexedDB: typeof globalThis.indexedDB !== "undefined",
        cryptoDatabasePrefix: handle.storageNamespace,
      });
      const crypto = handle.client.getCrypto?.();
      if (crypto && !crypto.setDeviceIsolationMode) {
        throw new Error("device-isolation-unavailable");
      }
      crypto?.setDeviceIsolationMode?.({ kind: 1 });
      return "ready";
    } catch {
      await this.releaseCryptoStoreLease();
      return "failed";
    }
  }

  private async releaseCurrentClient(): Promise<void> {
    this.calls.detach();
    const handle = this.handle;
    this.started = false;
    this.invalidateRunningOperations();
    this.paginationRequests.clear();
    this.encryptedRoomIds.clear();
    this.confirmedUnencryptedRoomIds.clear();
    this.abortAllAttachmentUploads();
    this.ignoredUserIds.clear();
    this.locallyPinnedIgnoredUserIds.clear();
    this.ignoredUsersAuthoritative = false;
    this.publishedPresence = undefined;
    this.presenceUnsupported = false;
    this.statusBeforeDnd = undefined;
    this.presenceRequest = Promise.resolve();
    if (handle) setIgnoredUserIdsForClient(handle.client, null);
    this.releaseProfileAvatarObjectUrls();
    if (!handle) {
      await this.releaseCryptoStoreLease();
      return;
    }
    this.eventBridge.detach();
    this.disposeEncryptionTrust();
    handle.client.stopClient();
    await this.releaseCryptoStoreLease();
    this.handle = null;
    this._session = null;
    this.deduplicator.reset();
  }

  private async releaseCryptoStoreLease(): Promise<void> {
    const lease = this.cryptoStoreLease;
    this.cryptoStoreLease = null;
    await lease?.release();
  }

  private resetState(): void {
    this.calls.detach();
    const client = this.handle?.client;
    this.started = false;
    this.invalidateRunningOperations();
    this.eventBridge.detach();
    this.disposeEncryptionTrust();
    this.handle = null;
    this._session = null;
    this._cryptoState = "unsupported";
    this.paginationRequests.clear();
    this.encryptedRoomIds.clear();
    this.confirmedUnencryptedRoomIds.clear();
    this.abortAllAttachmentUploads();
    this.ignoredUserIds.clear();
    this.locallyPinnedIgnoredUserIds.clear();
    this.ignoredUsersAuthoritative = false;
    this.publishedPresence = undefined;
    this.presenceUnsupported = false;
    this.statusBeforeDnd = undefined;
    this.presenceRequest = Promise.resolve();
    if (client) setIgnoredUserIdsForClient(client, null);
    this.releaseProfileAvatarObjectUrls();
    this.deduplicator.reset();
    this.transition("idle", 0);
  }

  private releaseProfileAvatarObjectUrls(): void {
    for (const objectUrl of this.profileAvatarObjectUrls) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Object URLs are browser-local and may already be revoked.
      }
    }
    this.profileAvatarObjectUrls.clear();
    this.profileAvatarObjectUrlByMxc.clear();
    this.profileAvatarResolutionRequests.clear();
  }

  private requireClient(): MatrixSdkClient {
    if (!this.handle) {
      throw new MatrixGatewayError(
        "invalid-session",
        "Sign in before using conversations.",
        false,
      );
    }
    return this.handle.client;
  }

  private requireSession(): MatrixSession {
    if (!this._session) {
      throw new MatrixGatewayError(
        "invalid-session",
        "Sign in before using conversations.",
        false,
      );
    }
    return this._session;
  }

  private requireTrustService(): EncryptionTrustService {
    if (!this.trustService) {
      throw new MatrixGatewayError(
        "crypto-unavailable",
        "Encryption trust is not available for this session.",
        false,
      );
    }
    return this.trustService;
  }

  private emit(event: MatrixGatewayEvent): void {
    const protectedEvent: MatrixGatewayEvent =
      event.type === "conversation"
        ? {
            ...event,
            conversation: this.withRoomEncryptionBelief(event.conversation),
          }
        : event.type === "conversations"
          ? {
              ...event,
              conversations: event.conversations.map((conversation) =>
                this.withRoomEncryptionBelief(conversation),
              ),
            }
          : event;
    for (const listener of [...this.subscribers]) listener(protectedEvent);
  }

  private transition(
    status: ConnectionState["status"],
    attempt: number,
    reason?: ConnectionState["reason"],
  ): void {
    const boundedAttempt = Math.min(
      this.maxReconnectAttempts,
      Math.max(0, attempt),
    );
    if (
      this._connectionState.status === status &&
      this._connectionState.attempt === boundedAttempt &&
      this._connectionState.reason === reason
    ) {
      return;
    }
    this._connectionState = {
      status,
      changedAt: this.now(),
      attempt: boundedAttempt,
      ...(reason ? { reason } : {}),
    };
    this.emit({ type: "connection", state: this._connectionState });
  }
}

export function createMatrixGateway(
  options: MatrixSdkGatewayOptions = {},
): MatrixGateway {
  return new MatrixSdkGateway(options);
}
