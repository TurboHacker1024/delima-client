/**
 * A deliberately small, internal structural view of matrix-js-sdk. Keeping
 * these types here makes the gateway straightforward to unit test without
 * allowing SDK objects into application code.
 */

import type { OidcClientConfig } from "matrix-js-sdk";
import type { AppSession } from "../domain/models";

export interface MatrixSdkLoginResponse {
  readonly access_token: string;
  readonly refresh_token?: string;
  readonly expires_in_ms?: number;
  readonly user_id: string;
  readonly device_id: string;
}

export interface MatrixSdkLoginFlow {
  readonly type: string;
  readonly oauth_aware_preferred?: boolean;
  readonly identity_providers?: readonly {
    readonly id: string;
    readonly name: string;
    readonly icon?: string;
    readonly brand?: string;
  }[];
}

export interface MatrixSdkEvent {
  readonly status?: string | null;
  /** Present for replies which belong to a Matrix thread. */
  readonly threadRootId?: string;
  /** Thread roots remain part of the room's main timeline. */
  readonly isThreadRoot?: boolean;
  getId(): string | undefined;
  getTxnId?(): string | undefined;
  getSender(): string | undefined;
  getRoomId(): string | undefined;
  getTs(): number;
  getType(): string;
  getStateKey?(): string | undefined;
  getWireType?(): string;
  getContent(): Record<string, unknown>;
  getOriginalContent?(): Record<string, unknown>;
  getUnsigned?(): Record<string, unknown>;
  getAssociatedId?(): string | undefined;
  isEncrypted?(): boolean;
  isDecryptionFailure?(): boolean;
  readonly decryptionFailureReason?: string | null;
  isRedacted?(): boolean;
  getClearContent?(): Record<string, unknown> | null;
  /**
   * Internal SDK capability used only as a guarded fallback for an explicit
   * user retry after a previous decryption failure. Normal decryption always
   * goes through MatrixClient.decryptEventIfNeeded.
   */
  attemptDecryption?(
    crypto: MatrixSdkCryptoApi,
    options?: { readonly isRetry?: boolean; readonly emit?: boolean },
  ): Promise<void>;
}

/** Raw client-event JSON returned by /search, /messages, and /context. */
export interface MatrixSdkRawEvent {
  readonly event_id?: string;
  readonly room_id?: string;
  readonly sender?: string;
  readonly origin_server_ts?: number;
  readonly type?: string;
  readonly content?: Record<string, unknown>;
  readonly unsigned?: Record<string, unknown>;
  readonly redacts?: string;
  readonly state_key?: string;
}

export interface MatrixSdkEventTimelineSet {
  getTimelineForEvent?(eventId?: string): MatrixSdkTimeline | null;
}

export type MatrixPresence = "offline" | "online" | "unavailable";

export interface MatrixSdkPresenceUser {
  readonly presence?: string;
  readonly currentlyActive?: boolean;
  readonly presenceStatusMsg?: string;
  readonly events?: { readonly presence?: MatrixSdkEvent | null };
}

export interface MatrixSdkMember {
  readonly roomId?: string;
  readonly userId: string;
  readonly name?: string;
  readonly rawDisplayName?: string;
  readonly membership?: string;
  /** Ephemeral room typing state exposed by matrix-js-sdk. */
  readonly typing?: boolean;
  readonly events?: {
    readonly member?: MatrixSdkEvent;
  };
  getDMInviter?(): string | undefined;
  readonly user?: MatrixSdkPresenceUser;
  getAvatarUrl?(
    baseUrl: string,
    width: number,
    height: number,
    resizeMethod: string,
    allowDefault: boolean,
    allowDirectLinks: boolean,
    useAuthentication?: boolean,
  ): string | null;
  /** Raw Matrix content URI, before public/authenticated media resolution. */
  getMxcAvatarUrl?(): string | undefined;
}

export interface MatrixSdkTimeline {
  getEvents(): MatrixSdkEvent[];
  getPaginationToken?(direction: "b" | "f"): string | null;
}

export interface MatrixSdkRoom {
  readonly roomId: string;
  readonly currentState?: {
    getStateEvents(
      eventType: string,
      stateKey: string,
    ): Pick<MatrixSdkEvent, "getContent" | "getStateKey"> | Pick<MatrixSdkEvent, "getContent" | "getStateKey">[] | null;
  };
  getType?(): string | undefined;
  isSpaceRoom?(): boolean;
  readonly name?: string;
  on?(event: string, listener: MatrixSdkListener): unknown;
  off?(event: string, listener: MatrixSdkListener): unknown;
  getCanonicalAlias?(): string | null;
  getMembers?(): MatrixSdkMember[];
  getJoinedMembers?(): MatrixSdkMember[];
  membersLoaded?(): boolean;
  loadMembersIfNeeded?(): Promise<boolean>;
  getMember?(userId: string): MatrixSdkMember | null;
  getMyMembership?(): string;
  getJoinedMemberCount?(): number;
  /** SDK DM fallback which also understands heroes and departed members. */
  getAvatarFallbackMember?(): MatrixSdkMember | undefined;
  guessDMUserId?(): string;
  getDMInviter?(): string | undefined;
  getUnreadNotificationCount?(type?: string): number;
  /** Notification count for the main room timeline, excluding threads. */
  getRoomUnreadNotificationCount?(type?: string): number;
  getAvatarUrl?(
    baseUrl: string,
    width: number,
    height: number,
    resizeMethod: string,
    allowDefault: boolean,
    useAuthentication?: boolean,
  ): string | null;
  /** Explicit m.room.avatar Matrix content URI. */
  getMxcAvatarUrl?(): string | null;
  hasEncryptionStateEvent?(): boolean;
  getLiveTimeline(): MatrixSdkTimeline;
  getUnfilteredTimelineSet?(): MatrixSdkEventTimelineSet;
  findEventById?(eventId: string): MatrixSdkEvent | undefined;
  getAccountData?(eventType: string): MatrixSdkEvent | undefined;
  /**
   * Latest valid public or private read receipt known to the SDK. Passing true
   * excludes implicit receipts synthesized from the user's own events.
   */
  getEventReadUpTo?(
    userId: string,
    ignoreSynthesized?: boolean,
  ): string | null;
  /** True only when the SDK can order the event against a known receipt. */
  hasUserReadEvent?(userId: string, eventId: string): boolean;
  /** Latest public read receipt in the main timeline for a participant. */
  getLastUnthreadedReceiptFor?(userId: string): {
    readonly ts?: unknown;
    readonly thread_id?: unknown;
  } | undefined;
}

export interface MatrixSdkPushRule {
  readonly enabled?: boolean;
  readonly actions?: readonly unknown[];
}

export interface MatrixSdkSearchRequestBody {
  readonly search_categories: {
    readonly room_events: {
      readonly search_term: string;
      readonly keys?: readonly ["content.body"];
      readonly order_by?: "rank" | "recent";
      readonly filter?: {
        readonly rooms?: readonly string[];
        readonly senders?: readonly string[];
        readonly types?: readonly ["m.room.message"];
        readonly limit?: number;
      };
      readonly event_context?: {
        readonly before_limit?: number;
        readonly after_limit?: number;
        readonly include_profile?: boolean;
      };
    };
  };
}

export interface MatrixSdkSearchResponse {
  readonly search_categories?: {
    readonly room_events?: {
      readonly count?: number;
      readonly highlights?: readonly string[];
      readonly next_batch?: string;
      readonly results?: readonly {
        readonly rank?: number;
        readonly result?: MatrixSdkRawEvent;
        readonly context?: {
          readonly events_before?: readonly MatrixSdkRawEvent[];
          readonly events_after?: readonly MatrixSdkRawEvent[];
          readonly profile_info?: Readonly<
            Record<
              string,
              {
                readonly displayname?: string;
                readonly avatar_url?: string;
              }
            >
          >;
        };
      }[];
    };
  };
}

export interface MatrixSdkMessagesResponse {
  readonly start?: string;
  readonly end?: string;
  readonly chunk?: readonly MatrixSdkRawEvent[];
}

export interface MatrixSdkPublicRoomsResponse {
  readonly chunk?: readonly {
    readonly room_id?: string;
    readonly name?: string;
    readonly avatar_url?: string;
    readonly topic?: string;
    readonly canonical_alias?: string;
    readonly aliases?: readonly string[];
    readonly num_joined_members?: number;
    readonly room_type?: string;
  }[];
  readonly next_batch?: string;
  readonly total_room_count_estimate?: number;
}

export type MatrixSdkListener = (...args: unknown[]) => void;

export interface MatrixSdkClient {
  on(event: string, listener: MatrixSdkListener): unknown;
  off(event: string, listener: MatrixSdkListener): unknown;
  startClient(options?: Record<string, unknown>): Promise<void> | void;
  stopClient(): void;
  clearStores?(options?: { cryptoDatabasePrefix?: string }): Promise<void>;
  logout?(stopClient?: boolean): Promise<unknown>;
  loginRequest?(request: Record<string, unknown>): Promise<MatrixSdkLoginResponse>;
  loginFlows?(): Promise<{ readonly flows: readonly MatrixSdkLoginFlow[] }>;
  getAuthMetadata?(): Promise<OidcClientConfig>;
  getSsoLoginUrl?(
    redirectUrl: string,
    loginType?: string,
    idpId?: string,
  ): string;
  whoami?(): Promise<{ user_id: string; device_id?: string }>;
  initRustCrypto?(options?: {
    useIndexedDB?: boolean;
    cryptoDatabasePrefix?: string;
  }): Promise<void>;
  getUserId(): string | null;
  getUser?(userId: string): MatrixSdkPresenceUser | null;
  getProfileInfo?(
    userId: string,
    info?: "avatar_url" | "displayname",
  ): Promise<{
    readonly avatar_url?: string;
    readonly displayname?: string;
  }>;
  getHomeserverUrl?(): string;
  getRooms(): MatrixSdkRoom[];
  getRoom(roomId: string): MatrixSdkRoom | null;
  getStateEvent?(roomId: string, eventType: string, stateKey: string): Promise<Record<string, unknown>>;
  getAccountData?(eventType: string): MatrixSdkEvent | undefined;
  /** Fetches authoritative account-data content before initial sync is ready. */
  getAccountDataFromServer?(
    eventType: string,
  ): Promise<Record<string, unknown> | null>;
  getIgnoredUsers?(): string[];
  isUserIgnored?(userId: string): boolean;
  setIgnoredUsers?(userIds: string[]): Promise<Record<string, never>>;
  getRoomPushRule?(
    scope: "global" | "device",
    roomId: string,
  ): MatrixSdkPushRule | undefined;
  readonly pushRules?: {
    readonly global?: {
      readonly override?: readonly {
        readonly rule_id?: string;
        readonly enabled?: boolean;
      }[];
    };
  };
  getPushActionsForEvent?(event: MatrixSdkEvent): {
    readonly notify?: boolean;
    readonly tweaks?: { readonly highlight?: boolean };
  };
  sendTyping?(
    roomId: string,
    isTyping: boolean,
    timeoutMs: number,
  ): Promise<unknown>;
  setSyncPresence?(presence?: MatrixPresence): Promise<void>;
  setPresence?(options: {
    readonly presence: MatrixPresence;
    readonly status_msg?: string;
  }): Promise<void>;
  getPresence?(userId: string): Promise<{ readonly status_msg?: string }>;
  sendEvent?(
    roomId: string,
    eventType: string,
    content: Record<string, unknown>,
    transactionId?: string,
  ): Promise<{ event_id: string }>;
  redactEvent?(
    roomId: string,
    eventId: string,
    transactionId?: string,
    options?: { readonly reason?: string },
  ): Promise<{ event_id: string }>;
  uploadContent?(
    file: XMLHttpRequestBodyInit,
    options?: {
      readonly name?: string;
      readonly type?: string;
      readonly includeFilename?: boolean;
      readonly progressHandler?: (progress: {
        readonly loaded: number;
        readonly total: number;
      }) => void;
      readonly abortController?: AbortController;
    },
  ): Promise<{ readonly content_uri: string }>;
  mxcUrlToHttp?(
    mxcUrl: string,
    width?: number,
    height?: number,
    resizeMethod?: string,
    allowDirectLinks?: boolean,
    allowRedirects?: boolean,
    useAuthentication?: boolean,
  ): string | null;
  getAccessToken?(): string | null;
  searchUserDirectory?(request: {
    readonly term: string;
    readonly limit?: number;
  }): Promise<{
    readonly results: readonly {
      readonly user_id: string;
      readonly display_name?: string;
      readonly avatar_url?: string;
    }[];
    readonly limited?: boolean;
  }>;
  search?(
    request: {
      readonly body: MatrixSdkSearchRequestBody;
      readonly next_batch?: string;
    },
    signal?: AbortSignal,
  ): Promise<MatrixSdkSearchResponse>;
  getEventMapper?(options?: {
    readonly preventReEmit?: boolean;
    readonly decrypt?: boolean;
  }): (event: MatrixSdkRawEvent) => MatrixSdkEvent;
  createMessagesRequest?(
    roomId: string,
    fromToken: string | null,
    limit: number | undefined,
    direction: "b" | "f",
  ): Promise<MatrixSdkMessagesResponse>;
  getEventTimeline?(
    timelineSet: MatrixSdkEventTimelineSet,
    eventId: string,
  ): Promise<MatrixSdkTimeline | null>;
  publicRooms?(request?: {
    readonly server?: string;
    readonly limit?: number;
    readonly since?: string;
    readonly filter?: {
      readonly generic_search_term?: string;
    };
  }): Promise<MatrixSdkPublicRoomsResponse>;
  createRoom?(options: Record<string, unknown>): Promise<{ room_id: string }>;
  invite?(roomId: string, userId: string): Promise<unknown>;
  joinRoom?(roomIdOrAlias: string): Promise<MatrixSdkRoom>;
  leave?(roomId: string): Promise<unknown>;
  setRoomMutePushRule?(
    scope: "global" | "device",
    roomId: string,
    mute: boolean,
  ): Promise<void> | undefined;
  addPushRule?(scope: string, kind: "room", roomId: string, body: { actions: readonly unknown[] }): Promise<unknown>;
  deletePushRule?(scope: string, kind: "room", roomId: string): Promise<unknown>;
  setPushRuleActions?(scope: string, kind: "room", roomId: string, actions: readonly unknown[]): Promise<unknown>;
  setPushRuleEnabled?(scope: string, kind: "room", roomId: string, enabled: boolean): Promise<unknown>;
  getPushRules?(): Promise<unknown>;
  readonly secretStorage?: { getDefaultKeyId(): Promise<string | null> };
  isInitialSyncComplete?(): boolean;
  getCrypto?(): MatrixSdkCryptoApi | undefined;
  decryptEventIfNeeded?(
    event: MatrixSdkEvent,
    options?: { readonly isRetry?: boolean; readonly emit?: boolean },
  ): Promise<void>;
  paginateEventTimeline?(
    timeline: MatrixSdkTimeline,
    options: { backwards: boolean; limit: number },
  ): Promise<boolean>;
  sendReadReceipt?(
    event: MatrixSdkEvent | null,
    receiptType?: unknown,
    unthreaded?: boolean,
  ): Promise<unknown>;
  setRoomReadMarkers?(
    roomId: string,
    fullyReadEventId: string,
    readReceiptEvent?: MatrixSdkEvent,
  ): Promise<unknown>;
}

export interface MatrixSdkVerificationRequest {
  readonly transactionId?: string;
  readonly otherUserId: string;
  readonly otherDeviceId?: string;
  readonly phase: number;
  readonly pending: boolean;
  readonly timeout: number | null;
  readonly methods: readonly string[];
  readonly verifier?: MatrixSdkVerifier;
  accept(): Promise<void>;
  cancel(): Promise<void>;
  startVerification(method: string): Promise<MatrixSdkVerifier>;
  on(event: "change", listener: () => void): unknown;
  off(event: "change", listener: () => void): unknown;
}

export interface MatrixSdkSasCallbacks {
  readonly sas: {
    readonly decimal?: readonly [number, number, number];
    readonly emoji?: readonly (readonly [string, string])[];
  };
  confirm(): Promise<void>;
  mismatch(): void;
  cancel(): void;
}

export interface MatrixSdkVerifier {
  readonly hasBeenCancelled: boolean;
  verify(): Promise<void>;
  cancel(error: Error): void;
  getShowSasCallbacks(): MatrixSdkSasCallbacks | null;
  on(event: "show_sas", listener: (sas: MatrixSdkSasCallbacks) => void): unknown;
  off(event: "show_sas", listener: (sas: MatrixSdkSasCallbacks) => void): unknown;
}

export interface MatrixSdkCryptoApi {
  /**
   * Restricts room-key sharing and decryption to cross-signed devices when
   * initialized with the OnlySignedDevicesIsolationMode discriminator.
   */
  setDeviceIsolationMode?(mode: { readonly kind: 1 }): void;
  isEncryptionEnabledInRoom(roomId: string): Promise<boolean>;
  /** Starts background key-sharing work before the user sends a room event. */
  prepareToEncrypt?(room: MatrixSdkRoom): void;
  getDeviceVerificationStatus(
    userId: string,
    deviceId: string,
  ): Promise<{ isVerified(): boolean } | null>;
  isSecretStorageReady(): Promise<boolean>;
  getSecretStorageStatus(): Promise<{
    readonly ready: boolean;
    readonly defaultKeyId: string | null;
  }>;
  userHasCrossSigningKeys?(userId?: string, downloadUncached?: boolean): Promise<boolean>;
  getCrossSigningStatus(): Promise<{
    readonly publicKeysOnDevice: boolean;
    readonly privateKeysInSecretStorage: boolean;
    readonly privateKeysCachedLocally: {
      readonly masterKey: boolean;
      readonly selfSigningKey: boolean;
      readonly userSigningKey: boolean;
    };
  }>;
  getActiveSessionBackupVersion(): Promise<string | null>;
  getKeyBackupInfo(): Promise<{ readonly version?: string } | null>;
  getSessionBackupPrivateKey?(): Promise<Uint8Array<ArrayBuffer> | null>;
  isKeyBackupTrusted?(info: { readonly version?: string }): Promise<{
    readonly trusted: boolean;
    readonly matchesDecryptionKey: boolean;
  }>;
  checkKeyBackupAndEnable(): Promise<{
    readonly trustInfo?: {
      readonly trusted?: boolean;
      readonly matchesDecryptionKey?: boolean;
    };
  } | null>;
  createRecoveryKeyFromPassphrase(password?: string): Promise<{
    readonly privateKey: Uint8Array<ArrayBuffer>;
    readonly encodedPrivateKey?: string;
    readonly keyInfo?: Record<string, unknown>;
  }>;
  bootstrapSecretStorage(options: {
    readonly createSecretStorageKey?: () => Promise<{
      readonly privateKey: Uint8Array<ArrayBuffer>;
      readonly encodedPrivateKey?: string;
      readonly keyInfo?: Record<string, unknown>;
    }>;
    readonly setupNewKeyBackup?: boolean;
    readonly setupNewSecretStorage?: boolean;
  }): Promise<void>;
  bootstrapCrossSigning(options: {
    readonly authUploadDeviceSigningKeys?: (
      makeRequest: (auth: Record<string, unknown> | null) => Promise<void>,
    ) => Promise<void>;
  }): Promise<void>;
  requestOwnUserVerification(): Promise<MatrixSdkVerificationRequest>;
  loadSessionBackupPrivateKeyFromSecretStorage(): Promise<void>;
  restoreKeyBackup(options?: {
    readonly progressCallback?: (progress: unknown) => void;
  }): Promise<{ readonly total: number; readonly imported: number }>;
}

export interface MatrixClientFactoryOptions {
  readonly baseUrl: string;
  readonly accessToken?: string;
  readonly session?: {
    readonly accessToken: string;
    readonly userId: string;
    readonly deviceId: string;
    readonly oauth?: AppSession["oauth"];
    readonly onRefresh?: (tokens: {
      accessToken: string;
      refreshToken?: string;
      expiry?: Date;
    }) => Promise<void>;
  };
}

export interface MatrixClientHandle {
  readonly client: MatrixSdkClient;
  readonly storageNamespace: string;
  readonly secretStorage?: MatrixSecretStorageBroker;
  readonly revokeOAuth?: () => Promise<void>;
  readonly setSyncPresencePolicy?: (presence: MatrixPresence) => void;
}

export type MatrixRecoveryCredentialKind = "recovery-key" | "passphrase";

export interface MatrixSecretStorageBroker {
  readonly callbacks: {
    getSecretStorageKey(
      options: {
        readonly keys: Readonly<Record<string, Record<string, unknown>>>;
      },
      name: string,
    ): Promise<readonly [string, Uint8Array<ArrayBuffer>] | null>;
    cacheSecretStorageKey(
      keyId: string,
      keyInfo: Record<string, unknown>,
      key: Uint8Array<ArrayBuffer>,
    ): void;
  };
  withCredential<T>(
    kind: MatrixRecoveryCredentialKind,
    secret: string,
    action: () => Promise<T>,
    preferredKeyId?: string,
  ): Promise<T>;
  withRawKey<T>(
    key: Uint8Array<ArrayBuffer>,
    action: () => Promise<T>,
  ): Promise<T>;
  clear(): void;
}

export interface MatrixClientFactory {
  create(options: MatrixClientFactoryOptions): Promise<MatrixClientHandle>;
}
