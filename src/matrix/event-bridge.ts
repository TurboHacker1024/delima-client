import type { ConnectionState } from "../domain/models";
import { MatrixEventDeduplicator } from "./deduplicator";
import {
  isExpiredSessionError,
  mapOperationError,
} from "./errors";
import { normalizeMatrixRoom } from "./normalize";
import { normalizeClientEvent, timelineForSdkRoom } from "./operations";
import { isKnownNonChatRoom, isMatrixChat, isNonChatRoomType } from "./chat-rooms";
import { isInvisibleRelationEvent } from "./relations";
import { isIgnoredUserListEvent } from "./ignored-users";
import type {
  MatrixSdkClient,
  MatrixSdkEvent,
  MatrixSdkListener,
  MatrixSdkMember,
  MatrixSdkRoom,
  MatrixSdkVerificationRequest,
} from "./sdk-types";
import type {
  MatrixGateway,
  MatrixGatewayEvent,
  MatrixSession,
} from "./types";

const SDK_EVENTS = {
  sync: "sync",
  accountData: "accountData",
  room: "Room",
  deleteRoom: "deleteRoom",
  roomName: "Room.name",
  roomTags: "Room.tags",
  roomAccountData: "Room.accountData",
  roomReceipt: "Room.receipt",
  roomMembership: "Room.myMembership",
  roomStateEvents: "RoomState.events",
  unread: "Room.UnreadNotifications",
  event: "event",
  typing: "RoomMember.typing",
  timeline: "Room.timeline",
  timelineReset: "Room.timelineReset",
  redaction: "Room.redaction",
  localEcho: "Room.localEchoUpdated",
  decrypted: "Event.decrypted",
  verificationRequestReceived: "crypto.verificationRequestReceived",
  userTrustStatusChanged: "userTrustStatusChanged",
  keyBackupStatus: "crypto.keyBackupStatus",
  keyBackupFailed: "crypto.keyBackupFailed",
  keyBackupSessionsRemaining: "crypto.keyBackupSessionsRemaining",
  keyBackupDecryptionKeyCached: "crypto.keyBackupDecryptionKeyCached",
  crossSigningKeysChanged: "crossSigning.keysChanged",
  devicesUpdated: "crypto.devicesUpdated",
} as const;

interface ListenerBinding {
  readonly event: string;
  readonly listener: MatrixSdkListener;
}

export interface MatrixEventBridgeOptions {
  readonly deduplicator: MatrixEventDeduplicator;
  readonly getSession: () => MatrixSession | null;
  readonly getConnectionState: () => ConnectionState;
  readonly getConversations: () => ReturnType<MatrixGateway["getConversations"]>;
  readonly getTimeline: (
    roomId: string,
  ) => ReturnType<MatrixGateway["getTimeline"]>;
  readonly isOnline: () => boolean;
  readonly emit: (event: MatrixGatewayEvent) => void;
  readonly transition: (
    status: ConnectionState["status"],
    attempt: number,
    reason?: ConnectionState["reason"],
  ) => void;
  readonly onSessionStopped: () => void;
  readonly onRoomProjected?: (room: MatrixSdkRoom) => void;
  readonly onCryptoStateChanged?: () => void;
  readonly onIgnoredUsersChanged?: () => void;
  readonly onInitialSync?: () => void;
  readonly onIncomingVerificationRequest?: (
    request: MatrixSdkVerificationRequest,
  ) => void;
}

function sdkEvent(value: unknown): MatrixSdkEvent | undefined {
  return value && typeof value === "object" && "getId" in value
    ? (value as MatrixSdkEvent)
    : undefined;
}

function sdkRoom(value: unknown): MatrixSdkRoom | undefined {
  return value && typeof value === "object" && "roomId" in value
    ? (value as MatrixSdkRoom)
    : undefined;
}

function sdkMember(value: unknown): MatrixSdkMember | undefined {
  return value && typeof value === "object" && "userId" in value
    ? (value as MatrixSdkMember)
    : undefined;
}

function sdkVerificationRequest(
  value: unknown,
): MatrixSdkVerificationRequest | undefined {
  if (!value || typeof value !== "object") return undefined;
  const request = value as Partial<MatrixSdkVerificationRequest>;
  return typeof request.otherUserId === "string" &&
    typeof request.phase === "number" &&
    typeof request.pending === "boolean" &&
    typeof request.accept === "function" &&
    typeof request.cancel === "function" &&
    typeof request.startVerification === "function"
    ? (value as MatrixSdkVerificationRequest)
    : undefined;
}

/** Owns the one-and-only registration of SDK events for an active client. */
export class MatrixEventBridge {
  private readonly bindings: ListenerBinding[];
  private readonly historyBatchDepth = new Map<string, number>();
  private readonly dirtyHistoryRooms = new Set<string>();
  private readonly liveEncryptedEventIds = new Set<string>();
  private readonly pendingLiveEvents = new Map<string, { event: MatrixSdkEvent; room: MatrixSdkRoom }>();
  private readonly roomUnreadBindings = new Map<
    string,
    { readonly room: MatrixSdkRoom; readonly listener: MatrixSdkListener }
  >();
  private client: MatrixSdkClient | null = null;
  private hasLivePrepared = false;
  private hasEmittedCachedSnapshot = false;
  private readonly nonChatRoomIds = new Set<string>();

  public constructor(private readonly options: MatrixEventBridgeOptions) {
    this.bindings = [
      { event: SDK_EVENTS.sync, listener: this.onSync },
      { event: SDK_EVENTS.accountData, listener: this.onAccountData },
      { event: SDK_EVENTS.room, listener: this.onRoom },
      { event: SDK_EVENTS.deleteRoom, listener: this.onDeleteRoom },
      { event: SDK_EVENTS.roomName, listener: this.onRoomMetadata },
      { event: SDK_EVENTS.roomTags, listener: this.onRoomMetadata },
      { event: SDK_EVENTS.roomAccountData, listener: this.onRoomAccountData },
      { event: SDK_EVENTS.roomReceipt, listener: this.onRoomReceipt },
      { event: SDK_EVENTS.roomMembership, listener: this.onRoomMembership },
      { event: SDK_EVENTS.roomStateEvents, listener: this.onRoomStateEvent },
      { event: SDK_EVENTS.event, listener: this.onPresenceEvent },
      { event: SDK_EVENTS.typing, listener: this.onTyping },
      { event: SDK_EVENTS.timeline, listener: this.onTimeline },
      { event: SDK_EVENTS.timelineReset, listener: this.onTimelineReset },
      { event: SDK_EVENTS.redaction, listener: this.onRedaction },
      { event: SDK_EVENTS.localEcho, listener: this.onLocalEcho },
      { event: SDK_EVENTS.decrypted, listener: this.onDecrypted },
      {
        event: SDK_EVENTS.verificationRequestReceived,
        listener: this.onVerificationRequestReceived,
      },
      {
        event: SDK_EVENTS.userTrustStatusChanged,
        listener: this.onCryptoStateChanged,
      },
      { event: SDK_EVENTS.keyBackupStatus, listener: this.onCryptoStateChanged },
      { event: SDK_EVENTS.keyBackupFailed, listener: this.onCryptoStateChanged },
      {
        event: SDK_EVENTS.keyBackupSessionsRemaining,
        listener: this.onCryptoStateChanged,
      },
      {
        event: SDK_EVENTS.keyBackupDecryptionKeyCached,
        listener: this.onCryptoStateChanged,
      },
      {
        event: SDK_EVENTS.crossSigningKeysChanged,
        listener: this.onCryptoStateChanged,
      },
      { event: SDK_EVENTS.devicesUpdated, listener: this.onCryptoStateChanged },
    ];
  }

  public attach(client: MatrixSdkClient): void {
    if (this.client === client) return;
    this.detach();
    this.client = client;
    this.hasLivePrepared = false;
    this.hasEmittedCachedSnapshot = false;
    for (const binding of this.bindings) {
      client.on(binding.event, binding.listener);
    }
    this.attachKnownRoomUnreadListeners();
  }

  public detach(): void {
    for (const { room, listener } of this.roomUnreadBindings.values()) {
      room.off?.(SDK_EVENTS.unread, listener);
    }
    this.roomUnreadBindings.clear();
    if (this.client) {
      for (const binding of this.bindings) {
        this.client.off(binding.event, binding.listener);
      }
    }
    this.client = null;
    this.hasLivePrepared = false;
    this.hasEmittedCachedSnapshot = false;
    this.nonChatRoomIds.clear();
    this.historyBatchDepth.clear();
    this.dirtyHistoryRooms.clear();
    this.liveEncryptedEventIds.clear();
    this.pendingLiveEvents.clear();
  }

  /**
   * Historical pagination adds SDK events one at a time. Suppressing those
   * bridge callbacks lets the gateway return one stable, fully projected page
   * instead of forcing the application through dozens of intermediate states.
   */
  public beginHistoryBatch(roomId: string): void {
    this.historyBatchDepth.set(
      roomId,
      (this.historyBatchDepth.get(roomId) ?? 0) + 1,
    );
  }

  public endHistoryBatch(
    roomId: string,
    options: { readonly flush?: boolean } = {},
  ): void {
    const depth = this.historyBatchDepth.get(roomId) ?? 0;
    if (depth > 1) {
      this.historyBatchDepth.set(roomId, depth - 1);
      return;
    }
    this.historyBatchDepth.delete(roomId);
    const dirty = this.dirtyHistoryRooms.delete(roomId);
    if (!dirty || options.flush !== true) return;
    try {
      this.options.emit({
        type: "messages",
        roomId,
        messages: this.options.getTimeline(roomId),
        mode: "replace",
      });
    } catch {
      // The room or session may have disappeared while a failed request was
      // unwinding. A stale batch must not revive it.
    }
  }

  private deferHistoryUpdate(roomId: string): boolean {
    if ((this.historyBatchDepth.get(roomId) ?? 0) < 1) return false;
    this.dirtyHistoryRooms.add(roomId);
    return true;
  }

  private projectTimeline(room: MatrixSdkRoom) {
    const client = this.client;
    const session = this.options.getSession();
    if (!client || !session) return [];
    try {
      return timelineForSdkRoom(
        client,
        session,
        room,
        this.options.deduplicator,
      );
    } catch {
      // Never let one malformed or transient room projection throw back into
      // matrix-js-sdk's sync loop. The current event still gets a guarded
      // one-event normalization fallback below.
      return [];
    }
  }

  private emitConversation(room: MatrixSdkRoom, coalesce = false): void {
    if (this.isNonChatRoom(room.roomId, room)) {
      this.hideNonChatRoom(room.roomId);
      return;
    }
    if (!isMatrixChat(room)) return;
    const client = this.client;
    const session = this.options.getSession();
    if (!client || !session) return;
    this.options.emit({
      type: "conversation",
      conversation: normalizeMatrixRoom(
        room,
        client,
        session.serverUrl,
        session.userId,
      ),
      ...(coalesce ? { coalesce: true } : {}),
    });
    this.options.onRoomProjected?.(room);
  }

  public isNonChatRoom(roomId: string, room = this.client?.getRoom(roomId)): boolean {
    return this.nonChatRoomIds.has(roomId) || Boolean(room && isKnownNonChatRoom(room));
  }

  public hideNonChatRoom(roomId: string): void {
    if (this.nonChatRoomIds.has(roomId)) return;
    this.nonChatRoomIds.add(roomId);
    this.detachRoomUnreadListener(roomId);
    this.options.deduplicator.reset(roomId);
    this.options.emit({ type: "conversation-removed", roomId });
  }

  private attachKnownRoomUnreadListeners(): void {
    this.client?.getRooms().forEach((room) => this.attachRoomUnreadListener(room));
  }

  private attachRoomUnreadListener(room: MatrixSdkRoom): void {
    if (this.isNonChatRoom(room.roomId, room) || !isMatrixChat(room)) return;
    const current = this.roomUnreadBindings.get(room.roomId);
    if (current?.room === room) return;
    if (current) {
      current.room.off?.(SDK_EVENTS.unread, current.listener);
      this.roomUnreadBindings.delete(room.roomId);
    }
    if (!room.on || !room.off) return;
    const listener: MatrixSdkListener = () => {
      if (this.roomUnreadBindings.get(room.roomId)?.room === room) {
        this.emitConversation(room);
      }
    };
    room.on(SDK_EVENTS.unread, listener);
    this.roomUnreadBindings.set(room.roomId, { room, listener });
  }

  private detachRoomUnreadListener(roomId: string): void {
    const current = this.roomUnreadBindings.get(roomId);
    if (!current) return;
    current.room.off?.(SDK_EVENTS.unread, current.listener);
    this.roomUnreadBindings.delete(roomId);
  }

  private readonly onSync: MatrixSdkListener = (state, _previous, data) => {
    if (typeof state !== "string") return;
    if (state === "PREPARED" || state === "SYNCING") {
      this.attachKnownRoomUnreadListeners();
      const fromCache =
        data !== null &&
        typeof data === "object" &&
        "fromCache" in data &&
        (data as { readonly fromCache?: unknown }).fromCache === true;
      if (fromCache) {
        if (!this.hasEmittedCachedSnapshot) {
          this.hasEmittedCachedSnapshot = true;
          this.options.emit({
            type: "conversations",
            conversations: this.options.getConversations(),
            source: "cache",
          });
        }
        return;
      }
      const wasPrepared = this.hasLivePrepared;
      this.hasLivePrepared = true;
      if (!wasPrepared) this.options.onInitialSync?.();
      this.options.transition("connected", 0);
      if (wasPrepared) this.flushPendingLiveEvents();
      if (!wasPrepared) {
        // Initial inspection can run before secret-storage account data arrives.
        this.options.onCryptoStateChanged?.();
        this.options.emit({
          type: "conversations",
          conversations: this.options.getConversations(),
          source: "sync",
        });
      }
      return;
    }
    if (state === "CATCHUP" || state === "RECONNECTING") {
      const attempt = this.options.getConnectionState().attempt + 1;
      this.options.transition(
        this.options.isOnline() ? "reconnecting" : "offline",
        attempt,
        "network",
      );
      return;
    }
    if (state === "ERROR") {
      const possibleError =
        data && typeof data === "object" && "error" in data
          ? (data as { error?: unknown }).error
          : data;
      if (isExpiredSessionError(possibleError)) {
        const client = this.client;
        this.options.transition("session-expired", 0, "authentication");
        this.options.emit({ type: "session-expired" });
        this.detach();
        client?.stopClient();
        this.options.onSessionStopped();
        return;
      }
      const online = this.options.isOnline();
      this.options.transition(
        online ? "sync-error" : "offline",
        this.options.getConnectionState().attempt,
        online ? "server" : "network",
      );
      this.options.emit({
        type: "error",
        error: mapOperationError(possibleError, "sync-failed").toJSON(),
      });
      return;
    }
    if (state === "STOPPED") this.options.transition("idle", 0);
  };

  private readonly onRoom: MatrixSdkListener = (roomValue) => {
    const room = sdkRoom(roomValue);
    if (room) {
      this.attachRoomUnreadListener(room);
      this.emitConversation(room, true);
    }
  };

  private readonly onDeleteRoom: MatrixSdkListener = (roomId) => {
    if (typeof roomId !== "string") return;
    this.detachRoomUnreadListener(roomId);
    this.options.deduplicator.reset(roomId);
    this.options.emit({ type: "conversation-removed", roomId });
  };

  private readonly onRoomMetadata: MatrixSdkListener = (...args) => {
    const room = args.map(sdkRoom).find(Boolean);
    if (room) this.emitConversation(room);
  };

  private readonly onRoomAccountData: MatrixSdkListener = (
    eventValue,
    roomValue,
  ) => {
    const event = sdkEvent(eventValue);
    const room = sdkRoom(roomValue);
    if (event?.getType() === "m.fully_read" && room) {
      this.emitConversation(room);
    }
  };

  private readonly onAccountData: MatrixSdkListener = (eventValue) => {
    const event = sdkEvent(eventValue);
    if (event?.getType().startsWith("m.secret_storage.")) {
      this.options.onCryptoStateChanged?.();
    }
    if (isIgnoredUserListEvent(event?.getType())) {
      this.options.onIgnoredUsersChanged?.();
    }
  };

  private readonly onRoomReceipt: MatrixSdkListener = (...args) => {
    const room = args.map(sdkRoom).find(Boolean);
    if (!room || !isMatrixChat(room)) return;
    // Receipts affect the compact "Seen by" marker beneath outgoing
    // messages, so refresh the projected timeline as well as room metadata.
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: this.projectTimeline(room),
      mode: "replace",
    });
    this.emitConversation(room, true);
  };

  private readonly onPresenceEvent: MatrixSdkListener = (value) => {
    if (!this.hasLivePrepared) return;
    const event = sdkEvent(value);
    if (event?.getType() !== "m.presence") return;
    const userId = event.getSender();
    const client = this.client;
    if (!userId || !client || userId === client.getUserId()) return;
    // A person can be present in multiple rooms. Update only their shared
    // conversations instead of replacing the whole workspace for each pulse.
    for (const room of client.getRooms()) {
      const count = room.getJoinedMemberCount?.();
      if (count !== undefined && count <= 10 && room.getMember?.(userId)) this.emitConversation(room, true);
    }
  };

  private readonly onTyping: MatrixSdkListener = (_eventValue, memberValue) => {
    const member = sdkMember(memberValue);
    const room = member?.roomId
      ? this.client?.getRoom(member.roomId)
      : null;
    if (room) this.emitConversation(room, true);
  };

  private readonly onRoomMembership: MatrixSdkListener = (
    roomValue,
    membershipValue,
  ) => {
    const room = sdkRoom(roomValue);
    if (!room || typeof membershipValue !== "string") return;
    if (this.isNonChatRoom(room.roomId, room)) {
      this.hideNonChatRoom(room.roomId);
      return;
    }
    if (!isMatrixChat(room) || membershipValue === "leave" || membershipValue === "ban") {
      this.detachRoomUnreadListener(room.roomId);
      this.options.deduplicator.reset(room.roomId);
      this.options.emit({ type: "conversation-removed", roomId: room.roomId });
      return;
    }
    this.emitConversation(room, true);
  };

  // A sync can append old events to the SDK's live timeline, including after
  // reconnecting. Only recent, unread events after the first server sync are
  // candidates for desktop alerts and live Activity cards.
  private isNewUnreadEvent(event: MatrixSdkEvent, room: MatrixSdkRoom): boolean {
    const timestamp = event.getTs();
    if (!this.hasLivePrepared || !Number.isFinite(timestamp) || timestamp <= 0 ||
        timestamp < Date.now() - 5 * 60_000) return false;
    const eventId = event.getId();
    const userId = this.client?.getUserId();
    if (eventId && userId) {
      try {
        if (room.hasUserReadEvent?.(userId, eventId) === true) return false;
      } catch {
        // The SDK may not yet have enough timeline information to order receipts.
      }
    }
    return true;
  }

  private readonly onTimeline: MatrixSdkListener = (
    eventValue,
    roomValue,
    toStartValue,
    removedValue,
    timelineDataValue,
  ) => {
    const event = sdkEvent(eventValue);
    const room = sdkRoom(roomValue);
    if (!event || !room || this.isNonChatRoom(room.roomId, room) || !isMatrixChat(room)) return;
    const eventId = event.getId();
    if (removedValue === true) {
      this.options.deduplicator.forget(room.roomId, eventId);
      this.options.emit({
        type: "messages",
        roomId: room.roomId,
        messages: this.projectTimeline(room),
        mode: "replace",
      });
      this.emitConversation(room, true);
      return;
    }
    if (toStartValue === true && this.deferHistoryUpdate(room.roomId)) {
      return;
    }
    if (!this.options.deduplicator.accept(room.roomId, eventId)) return;
    const client = this.client;
    if (!client) return;
    if (isInvisibleRelationEvent(event)) {
      this.options.emit({
        type: "messages",
        roomId: room.roomId,
        messages: this.projectTimeline(room),
        mode: "replace",
      });
      this.emitConversation(room, true);
      return;
    }
    const projected = this.projectTimeline(room);
    const message =
      projected.find(
        (candidate) =>
          (eventId && candidate.eventId === eventId) ||
          (event.getTxnId?.() && candidate.transactionId === event.getTxnId?.()),
      ) ??
      normalizeClientEvent(
        client,
        event,
        room,
        this.options.getSession()?.serverUrl ?? "",
      );
    if (!message) {
      // State events still change room metadata. In particular, an
      // m.room.encryption transition must reach persistence policy before a
      // later optimistic message can be cached.
      if (event.getType() === "m.room.encryption") {
        this.options.emit({
          type: "messages",
          roomId: room.roomId,
          messages: projected,
          mode: "replace",
        });
      }
      this.emitConversation(room, true);
      return;
    }
    const isLive =
      timelineDataValue !== null &&
      typeof timelineDataValue === "object" &&
      "liveEvent" in timelineDataValue &&
      (timelineDataValue as { liveEvent?: unknown }).liveEvent === true &&
      toStartValue !== true &&
      this.isNewUnreadEvent(event, room);
    if (isLive && eventId) {
      if (this.pendingLiveEvents.size >= 500) {
        const oldest = this.pendingLiveEvents.keys().next().value;
        if (oldest !== undefined) this.pendingLiveEvents.delete(oldest);
      }
      this.pendingLiveEvents.set(`${room.roomId}\u0000${eventId}`, { event, room });
    }
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: [message],
      mode: toStartValue === true ? "prepend" : "append",
      live: false,
    });
    this.emitConversation(room, true);
  };

  // The SDK adds timeline events before receipts in the same sync response.
  // Decide only after SYNCING so a receipt from another device can suppress an
  // alert for a message that was already read there.
  private flushPendingLiveEvents(): void {
    const pending = [...this.pendingLiveEvents.values()];
    this.pendingLiveEvents.clear();
    for (const { event, room } of pending) {
      if (!this.isNewUnreadEvent(event, room) || !isMatrixChat(room)) continue;
      this.emitUpdatedEvent(event, room, undefined, true);
    }
  }

  private readonly onTimelineReset: MatrixSdkListener = (roomValue) => {
    const room = sdkRoom(roomValue);
    if (!room || !isMatrixChat(room)) return;
    this.options.deduplicator.reset(room.roomId);
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: this.projectTimeline(room),
      mode: "replace",
    });
  };

  private readonly onRedaction: MatrixSdkListener = (eventValue, roomValue) => {
    const event = sdkEvent(eventValue);
    const room = sdkRoom(roomValue);
    if (!event || !room || !isMatrixChat(room)) return;
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: this.projectTimeline(room),
      mode: "replace",
    });
    this.emitConversation(room, true);
  };

  private readonly onLocalEcho: MatrixSdkListener = (
    eventValue,
    roomValue,
    oldEventIdValue,
  ) => {
    const event = sdkEvent(eventValue);
    const room = sdkRoom(roomValue);
    if (!event || !room || !isMatrixChat(room)) return;
    const oldEventId =
      typeof oldEventIdValue === "string" ? oldEventIdValue : undefined;
    this.options.deduplicator.forget(room.roomId, oldEventId);
    this.emitUpdatedEvent(event, room, oldEventId ? [oldEventId] : undefined);
  };

  private readonly onDecrypted: MatrixSdkListener = (eventValue) => {
    const event = sdkEvent(eventValue);
    if (!event) return;
    const roomId = event.getRoomId();
    const room = roomId ? this.client?.getRoom(roomId) : null;
    if (room && isMatrixChat(room) && !this.deferHistoryUpdate(room.roomId)) {
      this.emitUpdatedEvent(event, room);
    }
  };

  private readonly onVerificationRequestReceived: MatrixSdkListener = (
    requestValue,
  ) => {
    const request = sdkVerificationRequest(requestValue);
    if (!request) return;
    this.options.onIncomingVerificationRequest?.(request);
    this.options.onCryptoStateChanged?.();
  };

  private readonly onCryptoStateChanged: MatrixSdkListener = () => {
    this.options.onCryptoStateChanged?.();
  };

  private readonly onRoomStateEvent: MatrixSdkListener = (eventValue) => {
    const event = sdkEvent(eventValue);
    if (!event) return;
    const roomId = event.getRoomId();
    if (!roomId) return;
    if (event.getType() === "m.room.create" && event.getStateKey?.() === "" && isNonChatRoomType(event.getContent().type)) {
      this.hideNonChatRoom(roomId);
      return;
    }
    const room = this.client?.getRoom(roomId);
    if (!room || !isMatrixChat(room)) return;
    if (event.getType() === "m.room.power_levels") {
      this.options.emit({ type: "room-power", roomId: room.roomId });
      return;
    }
    if (event.getType() === "m.room.member") {
      // Small rosters loaded through the SDK stay complete as live membership
      // changes arrive; publish the updated count/names as one room summary.
      this.emitConversation(room, true);
      return;
    }
    if (event.getType() !== "m.room.encryption") return;
    // Re-project immediately so clear attachments already in memory are
    // reclassified against the newly loaded encryption transition.
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: this.projectTimeline(room),
      mode: "replace",
    });
    this.emitConversation(room, true);
  };

  private emitUpdatedEvent(
    event: MatrixSdkEvent,
    room: MatrixSdkRoom,
    removedEventIds?: readonly string[],
    newLive = false,
  ): void {
    const client = this.client;
    if (!client) return;
    if (isInvisibleRelationEvent(event)) {
      this.options.emit({
        type: "messages",
        roomId: room.roomId,
        messages: this.projectTimeline(room),
        mode: "replace",
        ...(removedEventIds ? { removedEventIds } : {}),
      });
      this.emitConversation(room, true);
      return;
    }
    const projected = this.projectTimeline(room);
    const message =
      projected.find(
        (candidate) =>
          (event.getId() && candidate.eventId === event.getId()) ||
          (event.getTxnId?.() && candidate.transactionId === event.getTxnId?.()),
      ) ??
      normalizeClientEvent(
        client,
        event,
        room,
        this.options.getSession()?.serverUrl ?? "",
      );
    if (!message) return;
    const eventId = event.getId();
    if (newLive && eventId && message.kind === "encrypted") {
      if (this.liveEncryptedEventIds.size >= 500) {
        const oldest = this.liveEncryptedEventIds.values().next().value;
        if (oldest !== undefined) this.liveEncryptedEventIds.delete(oldest);
      }
      this.liveEncryptedEventIds.add(eventId);
    }
    const decryptedLive = Boolean(
      eventId &&
        message.kind !== "encrypted" &&
        this.liveEncryptedEventIds.delete(eventId) &&
        this.isNewUnreadEvent(event, room),
    );
    this.options.deduplicator.remember(room.roomId, message.eventId);
    this.options.emit({
      type: "messages",
      roomId: room.roomId,
      messages: [message],
      mode: "upsert",
      ...((decryptedLive || (newLive && message.kind !== "encrypted")) ? { live: true } : {}),
      ...(removedEventIds ? { removedEventIds } : {}),
    });
    this.emitConversation(room, true);
  }
}
