import type {
  AppSession,
  ConnectionState,
  Conversation,
  TimelineMessage,
} from "../domain/models";
import type { AttachmentKind, TimelineAttachment } from "../domain/media";
import type { AccountStatus } from "../domain/account-status";
import type { ModerationMember, RoomModerationAction, RoomModerationView } from "../domain/room-moderation";
import type { MatrixWorkspace } from "./workspace";
import type { CallCommand, CallView } from "../domain/call";
import type { EncryptionTrustState } from "../domain/encryption-trust";
import type {
  PresentGeneratedRecoveryKey,
  RequestAccountPassword,
  UseRecoveryCredential,
} from "../services/encryption-trust-service";
import type { PresentVerificationSas } from "./encryption-trust-adapter";

/**
 * The serializable session shape owned by the application. Passwords are never
 * retained. Access tokens are sensitive and must not be logged.
 */
export interface MatrixSession extends AppSession {
  readonly deviceId: string;
  readonly expiresAt?: number;
}

export interface PasswordLoginRequest {
  readonly serverAddress: string;
  readonly username: string;
  readonly password: string;
  readonly deviceName?: string;
}

export interface TokenLoginRequest {
  readonly serverAddress: string;
  /** Single-use token returned by the Matrix SSO flow. Never persist this. */
  readonly loginToken: string;
  readonly deviceName?: string;
}

export interface SyncOptions {
  readonly initialTimelineLimit?: number;
  readonly lazyLoadMembers?: boolean;
}

export interface SendMessageRequest {
  readonly roomId: string;
  readonly body: string;
  /** Sanitized user-authored HTML. Incoming HTML must be sanitized by the UI. */
  readonly formattedBody?: string;
  /** Reuse this value only when retrying the same logical send. */
  readonly transactionId?: string;
  readonly replyTo?: {
    readonly eventId: string;
    readonly senderId: string;
    readonly body: string;
  };
}

export interface RetryMessageRequest extends SendMessageRequest {
  readonly transactionId: string;
}

export interface SendMessageResult {
  readonly eventId: string;
  readonly transactionId: string;
}

export interface EditMessageRequest {
  readonly roomId: string;
  readonly eventId: string;
  readonly body: string;
  readonly transactionId?: string;
}

export interface RedactMessageRequest {
  readonly roomId: string;
  readonly eventId: string;
  readonly reason?: string;
  readonly transactionId?: string;
}

export interface SendReactionRequest {
  readonly roomId: string;
  readonly eventId: string;
  readonly key: string;
  readonly transactionId?: string;
}

export interface SendAttachmentRequest {
  readonly roomId: string;
  readonly file: Blob;
  readonly name: string;
  readonly mimeType: string;
  readonly kind: AttachmentKind;
  readonly voiceDurationMs?: number;
  readonly width?: number;
  readonly height?: number;
  readonly transactionId?: string;
  readonly abortController?: AbortController;
  readonly onProgress?: (loaded: number, total: number) => void;
}

export interface DownloadAttachmentRequest {
  readonly roomId: string;
  readonly attachment: TimelineAttachment;
  readonly signal?: AbortSignal;
}

export interface UserDirectoryResult {
  readonly userId: string;
  readonly displayName?: string;
  readonly avatarUrl?: string;
  /** Internal raw source, resolved by the gateway before results reach UI. */
  readonly avatarMxcUrl?: string;
}

export type MatrixSearchRecordKind = "message" | "file" | "link";
export type MatrixSearchRecordSource = "server" | "history";

/** Small, plain-text context projection used only to render a search preview. */
export interface MatrixSearchContextItem {
  readonly eventId: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly senderAvatarUrl?: string;
  readonly timestamp: number;
  readonly body?: string;
}

/**
 * Search-safe event projection. It deliberately excludes ciphertext, formatted
 * HTML, attachment keys, access tokens, and SDK event objects.
 */
export interface MatrixSearchRecord {
  readonly roomId: string;
  readonly eventId: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly senderAvatarUrl?: string;
  readonly body: string;
  readonly timestamp: number;
  readonly kind: MatrixSearchRecordKind;
  readonly source: MatrixSearchRecordSource;
  /** Synapse relevance score. Local-history records do not have one. */
  readonly rank?: number;
  /** True when Delima decrypted this record locally before indexing it. */
  readonly encrypted: boolean;
  readonly linkUrl?: string;
  readonly attachmentName?: string;
  readonly attachmentMimeType?: string;
  readonly attachmentSize?: number;
  readonly context?: {
    readonly before: readonly MatrixSearchContextItem[];
    readonly after: readonly MatrixSearchContextItem[];
  };
}

export interface MatrixRoomEventSearchRequest {
  readonly term: string;
  readonly limit?: number;
  /**
   * Explicit, application-verified unencrypted room scope. A global/empty
   * Synapse search is intentionally unsupported so encrypted query text cannot
   * be sprayed across the account by a future caller.
   */
  readonly roomIds: readonly string[];
  readonly senderIds?: readonly string[];
  /** Inclusive lower timestamp bound, applied to normalized server results. */
  readonly after?: number;
  /** Exclusive upper timestamp bound, applied to normalized server results. */
  readonly before?: number;
  readonly order?: "rank" | "recent";
  readonly nextToken?: string;
  readonly signal?: AbortSignal;
}

export interface MatrixRoomEventSearchPage {
  readonly records: readonly MatrixSearchRecord[];
  readonly nextToken?: string;
  readonly hasMore: boolean;
  readonly total?: number;
  readonly highlights: readonly string[];
  /**
   * Unsupported or server-disabled search is a normal provider state so local
   * encrypted search can continue without surfacing a fatal application error.
   */
  readonly availability: "available" | "unavailable";
}

export interface MatrixHistoryScanRequest {
  readonly roomId: string;
  readonly fromToken?: string;
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

/** One bounded /messages page. No SDK timeline or prior page is retained. */
export interface MatrixHistoryScanPage {
  readonly roomId: string;
  readonly records: readonly MatrixSearchRecord[];
  readonly nextToken?: string;
  readonly hasMore: boolean;
  readonly complete: boolean;
  readonly scannedEventCount: number;
  readonly decryptionFailureCount: number;
  /** Targets of redactions encountered while scanning this page. */
  readonly redactedEventIds: readonly string[];
}

export interface MatrixEventContextRequest {
  readonly roomId: string;
  readonly eventId: string;
  /** Maximum number of nearby events retained on each side of the target. */
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

export interface MatrixEventContextPage {
  readonly roomId: string;
  readonly eventId: string;
  readonly messages: readonly TimelineMessage[];
  readonly focusIndex: number;
  readonly beforeToken?: string;
  readonly afterToken?: string;
  readonly hasMoreBefore: boolean;
  readonly hasMoreAfter: boolean;
}

export interface MatrixPublicRoomSearchRequest {
  readonly term: string;
  readonly limit?: number;
  readonly nextToken?: string;
  /** Optional remote homeserver whose public directory should be searched. */
  readonly server?: string;
  readonly signal?: AbortSignal;
}

export interface MatrixPublicRoomSearchResult {
  readonly roomId: string;
  readonly name: string;
  readonly canonicalAlias?: string;
  readonly topic?: string;
  readonly avatarUrl?: string;
  readonly avatarMxcUrl?: string;
  readonly memberCount?: number;
  /** Available only when the room is already represented in the local SDK. */
  readonly encrypted?: boolean;
}

export interface MatrixPublicRoomSearchPage {
  readonly rooms: readonly MatrixPublicRoomSearchResult[];
  readonly nextToken?: string;
  readonly hasMore: boolean;
  readonly total?: number;
}

export interface CreateConversationRequest {
  readonly name?: string;
  readonly topic?: string;
  readonly inviteUserIds: readonly string[];
  readonly direct: boolean;
  readonly encrypted: boolean;
}

export interface TimelinePage {
  readonly roomId: string;
  readonly messages: readonly TimelineMessage[];
  readonly hasMore: boolean;
}

export type CryptoState = "ready" | "unsupported" | "failed";

/** Non-secret metadata for an own-device verification waiting for review. */
export interface PendingDeviceVerification {
  readonly deviceId?: string;
}

export type MatrixGatewayEvent =
  | { readonly type: "call"; readonly call?: CallView }
  | { readonly type: "profile"; readonly displayName: string }
  | { readonly type: "presence-write"; readonly problem?: "unsupported" | "failed" }
  | { readonly type: "room-power"; readonly roomId: string }
  | {
      readonly type: "connection";
      readonly state: ConnectionState;
    }
  | {
      readonly type: "conversations";
      readonly conversations: readonly Conversation[];
      readonly source: "cache" | "sync" | "incremental";
    }
  | {
      readonly type: "conversation";
      readonly conversation: Conversation;
      /** Background repairs may be combined into one application-store pass. */
      readonly coalesce?: boolean;
    }
  | {
      readonly type: "conversation-removed";
      readonly roomId: string;
    }
  | {
      readonly type: "messages";
      readonly roomId: string;
      readonly messages: readonly TimelineMessage[];
      readonly mode: "append" | "prepend" | "upsert" | "replace";
      /** True only for a newly received live-sync event, never cache/history. */
      readonly live?: boolean;
      readonly removedEventIds?: readonly string[];
    }
  | {
      readonly type: "ignored-users";
      readonly userIds: readonly string[];
      readonly source: "cache" | "sync" | "local";
    }
  | {
      readonly type: "session-expired";
    }
  | {
      readonly type: "crypto";
      readonly state: CryptoState;
    }
  | {
      readonly type: "encryption-trust";
      readonly state: EncryptionTrustState;
    }
  | {
      readonly type: "incoming-device-verification";
      readonly request: PendingDeviceVerification | null;
    }
  | {
      readonly type: "error";
      readonly error: MatrixGatewayErrorShape;
    };

export type MatrixGatewayListener = (event: MatrixGatewayEvent) => void;

export type MatrixGatewayErrorCode =
  | "invalid-server"
  | "server-unavailable"
  | "invalid-credentials"
  | "rate-limited"
  | "invalid-session"
  | "session-expired"
  | "crypto-unavailable"
  | "sync-failed"
  | "room-not-found"
  | "event-not-found"
  | "invalid-message"
  | "send-failed"
  | "history-failed"
  | "relation-failed"
  | "media-failed"
  | "media-invalid"
  | "directory-failed"
  | "search-failed"
  | "room-create-failed"
  | "membership-failed"
  | "privacy-blocked"
  | "verification-failed"
  | "recovery-failed"
  | "receipt-failed"
  | "logout-failed"
  | "local-storage-failed"
  | "unknown";

export interface MatrixGatewayErrorShape {
  readonly code: MatrixGatewayErrorCode;
  readonly message: string;
  readonly recoverable: boolean;
  readonly httpStatus?: number;
  /** Matrix error code only. No server response body or secret-bearing message. */
  readonly technicalCode?: string;
}

/** The only Matrix-facing interface application stores and UI should consume. */
export interface MatrixGateway {
  setAccountStatus(status: AccountStatus, publish?: boolean): void;
  checkRecoveryCredential?(kind: "recovery-key" | "passphrase", credential: string): Promise<void>;
  readRoomModeration(roomId: string): Promise<RoomModerationView>;
  readonly workspace?: MatrixWorkspace;
  readRoomMemberModeration(roomId: string, userId: string): Promise<ModerationMember | undefined>;
  moderateRoom(roomId: string, action: RoomModerationAction): Promise<void>;
  canModerateMessage(roomId: string, eventId: string): boolean;
  startDirectCall(roomId: string, video: boolean): Promise<void>;
  controlCall(command: CallCommand): Promise<void>;
  readonly connectionState: ConnectionState;
  readonly cryptoState: CryptoState;
  readonly encryptionTrustState: EncryptionTrustState;
  readonly currentSession: MatrixSession | null;

  subscribe(listener: MatrixGatewayListener): () => void;
  login(request: PasswordLoginRequest): Promise<MatrixSession>;
  loginWithToken(request: TokenLoginRequest): Promise<MatrixSession>;
  restoreSession(session: AppSession | MatrixSession): Promise<MatrixSession>;
  start(options?: SyncOptions): Promise<void>;
  stop(): void;
  /** Permanently releases the active client and its single-tab crypto lease. */
  dispose(): Promise<void>;
  getConversations(): readonly Conversation[];
  isNonChatRoom?(roomId: string): boolean;
  /** Seeds a persisted privacy barrier before the SDK account-data cache is ready. */
  seedIgnoredUserIds(userIds: readonly string[]): void;
  getIgnoredUserIds(): readonly string[];
  /** Refreshes the authoritative server ignore list before cached content is shown. */
  refreshIgnoredUserIds(): Promise<readonly string[]>;
  setUserIgnored(userId: string, ignored: boolean): Promise<void>;
  getTimeline(roomId: string): readonly TimelineMessage[];
  /**
   * Repairs rooms whose prepared sync window contains no displayable event.
   * Implementations must bound concurrency and ignore stale sessions.
   */
  hydrateConversationSummaries(): Promise<void>;
  /** Loads the complete joined-member list only when the room is small. */
  hydrateRoomMembers(roomId: string, maxMembers?: number): Promise<void>;
  getMentionCandidates(roomId: string): Promise<readonly UserDirectoryResult[]>;
  paginate(roomId: string, limit?: number): Promise<TimelinePage>;
  /** Retries one failed encrypted event, or every loaded encrypted event. */
  retryDecryption(roomId: string, eventId?: string): Promise<void>;
  sendMessage(request: SendMessageRequest): Promise<SendMessageResult>;
  retryMessage(request: RetryMessageRequest): Promise<SendMessageResult>;
  editMessage(request: EditMessageRequest): Promise<SendMessageResult>;
  redactMessage(request: RedactMessageRequest): Promise<SendMessageResult>;
  sendReaction(request: SendReactionRequest): Promise<SendMessageResult>;
  sendAttachment(request: SendAttachmentRequest): Promise<SendMessageResult>;
  downloadAttachment(request: DownloadAttachmentRequest): Promise<Blob>;
  searchUsers(
    query: string,
    limit?: number,
    signal?: AbortSignal,
  ): Promise<readonly UserDirectoryResult[]>;
  searchRoomEvents(
    request: MatrixRoomEventSearchRequest,
  ): Promise<MatrixRoomEventSearchPage>;
  scanRoomHistoryPage(
    request: MatrixHistoryScanRequest,
  ): Promise<MatrixHistoryScanPage>;
  loadEventContext(
    request: MatrixEventContextRequest,
  ): Promise<MatrixEventContextPage>;
  searchPublicRooms(
    request: MatrixPublicRoomSearchRequest,
  ): Promise<MatrixPublicRoomSearchPage>;
  createConversation(request: CreateConversationRequest): Promise<string>;
  inviteUser(roomId: string, userId: string): Promise<void>;
  joinRoom(address: string): Promise<string>;
  leaveRoom(roomId: string): Promise<void>;
  acceptInvitation(roomId: string): Promise<void>;
  declineInvitation(roomId: string): Promise<void>;
  setRoomMuted(roomId: string, muted: boolean): Promise<void>;
  setRoomNotificationMode?(roomId: string, mode: "all" | "mentions" | "off" | "default"): Promise<void>;
  inspectEncryptionTrust(): Promise<EncryptionTrustState>;
  verifyCurrentDevice(
    presentSas: PresentVerificationSas,
  ): Promise<EncryptionTrustState>;
  setupSecureRecovery(
    presentGeneratedRecoveryKey: PresentGeneratedRecoveryKey,
    requestAccountPassword?: RequestAccountPassword,
    decryptionPassword?: string,
  ): Promise<EncryptionTrustState>;
  recoverSecureHistory(
    withRecoveryCredential: UseRecoveryCredential,
    activeRoomId?: string,
  ): Promise<EncryptionTrustState>;
  interruptEncryptionTrust(): boolean;
  /** Announces active composing state; callers must always clear it on blur/send. */
  sendTyping(roomId: string, isTyping: boolean): Promise<void>;
  sendReadReceipt(roomId: string, eventId: string, privateReceipt?: boolean): Promise<void>;
  logout(options?: { clearLocalData?: boolean }): Promise<void>;
  clearSession(): Promise<void>;
}
