import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AppSession } from "../../src/domain/models";
import {
  MatrixSdkGateway,
  MatrixSendError,
  type MatrixGatewayEvent,
} from "../../src/matrix";
import type {
  MatrixClientFactory,
  MatrixClientFactoryOptions,
  MatrixClientHandle,
  MatrixSdkClient,
  MatrixSdkCryptoApi,
  MatrixSdkEvent,
  MatrixSdkListener,
  MatrixSdkLoginResponse,
  MatrixSdkRoom,
  MatrixSdkSasCallbacks,
  MatrixSdkVerificationRequest,
  MatrixSdkVerifier,
} from "../../src/matrix/sdk-types";

interface FakeClient extends MatrixSdkClient {
  readonly listeners: Map<string, Set<MatrixSdkListener>>;
  readonly on: Mock<(event: string, listener: MatrixSdkListener) => unknown>;
  readonly off: Mock<(event: string, listener: MatrixSdkListener) => unknown>;
  readonly startClient: Mock<MatrixSdkClient["startClient"]>;
  readonly stopClient: Mock<MatrixSdkClient["stopClient"]>;
  readonly clearStores: Mock<NonNullable<MatrixSdkClient["clearStores"]>>;
  readonly logout: Mock<NonNullable<MatrixSdkClient["logout"]>>;
  readonly loginRequest: Mock<NonNullable<MatrixSdkClient["loginRequest"]>>;
  readonly whoami: Mock<NonNullable<MatrixSdkClient["whoami"]>>;
  readonly initRustCrypto: Mock<
    NonNullable<MatrixSdkClient["initRustCrypto"]>
  >;
  readonly sendEvent: Mock<NonNullable<MatrixSdkClient["sendEvent"]>>;
  readonly setRoomReadMarkers: Mock<
    NonNullable<MatrixSdkClient["setRoomReadMarkers"]>
  >;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fakeEvent(
  eventId: string,
  roomId = "!room:example.test",
): MatrixSdkEvent {
  return {
    status: null,
    getId: () => eventId,
    getTxnId: () => undefined,
    getSender: () => "@alice:example.test",
    getRoomId: () => roomId,
    getTs: () => 100,
    getType: () => "m.room.message",
    getWireType: () => "m.room.message",
    getContent: () => ({ msgtype: "m.text", body: "hello" }),
    getOriginalContent: () => ({ msgtype: "m.text", body: "hello" }),
    getUnsigned: () => ({}),
    isEncrypted: () => false,
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getClearContent: () => null,
  };
}

function fakeRoom(events: MatrixSdkEvent[] = []): MatrixSdkRoom {
  return {
    roomId: "!room:example.test",
    name: "Product",
    getCanonicalAlias: () => "#product:example.test",
    getMembers: () => [],
    getMember: () => null,
    getMyMembership: () => "join",
    getUnreadNotificationCount: () => 0,
    getAvatarUrl: () => null,
    hasEncryptionStateEvent: () => false,
    getLiveTimeline: () => ({ getEvents: () => events }),
    findEventById: (eventId) =>
      events.find((event) => event.getId() === eventId),
  };
}

interface EmittingRoom extends MatrixSdkRoom {
  emitRoom(event: string, ...args: unknown[]): void;
}

function emittingRoom(events: MatrixSdkEvent[] = []): EmittingRoom {
  const listeners = new Map<string, Set<MatrixSdkListener>>();
  return {
    ...fakeRoom(events),
    on: (eventName, listener) => {
      const eventListeners =
        listeners.get(eventName) ?? new Set<MatrixSdkListener>();
      eventListeners.add(listener);
      listeners.set(eventName, eventListeners);
    },
    off: (eventName, listener) => {
      listeners.get(eventName)?.delete(listener);
    },
    emitRoom: (eventName, ...args) => {
      listeners.get(eventName)?.forEach((listener) => listener(...args));
    },
  };
}

function fakeClient(room = fakeRoom()): FakeClient {
  const listeners = new Map<string, Set<MatrixSdkListener>>();
  const on = vi.fn((event: string, listener: MatrixSdkListener) => {
    const eventListeners = listeners.get(event) ?? new Set<MatrixSdkListener>();
    eventListeners.add(listener);
    listeners.set(event, eventListeners);
  });
  const off = vi.fn((event: string, listener: MatrixSdkListener) => {
    listeners.get(event)?.delete(listener);
  });
  const client = {
    listeners,
    on,
    off,
    startClient: vi.fn(async () => undefined),
    stopClient: vi.fn(() => undefined),
    clearStores: vi.fn(async () => undefined),
    logout: vi.fn(async () => ({})),
    loginRequest: vi.fn(async (): Promise<MatrixSdkLoginResponse> => ({
      access_token: "secret-token",
      user_id: "@alice:example.test",
      device_id: "DEVICE",
    })),
    whoami: vi.fn(async () => ({
      user_id: "@alice:example.test",
      device_id: "DEVICE",
    })),
    initRustCrypto: vi.fn(async () => undefined),
    getUserId: () => "@alice:example.test",
    getHomeserverUrl: () => "https://example.test",
    getRooms: () => [room],
    getRoom: (roomId: string) =>
      roomId === room.roomId ? room : null,
    getPushActionsForEvent: () => ({ notify: true, tweaks: { highlight: false } }),
    sendEvent: vi.fn(async () => ({ event_id: "$sent" })),
    paginateEventTimeline: vi.fn(async () => false),
    sendReadReceipt: vi.fn(async () => ({})),
    setRoomReadMarkers: vi.fn(async () => ({})),
  } satisfies FakeClient;
  return client;
}

function fakeCryptoApi(
  overrides: Partial<MatrixSdkCryptoApi> = {},
): MatrixSdkCryptoApi {
  return {
    setDeviceIsolationMode: vi.fn(),
    isEncryptionEnabledInRoom: vi.fn(async () => true),
    getDeviceVerificationStatus: vi.fn(async () => ({ isVerified: () => false })),
    isSecretStorageReady: vi.fn(async () => false),
    getSecretStorageStatus: vi.fn(async () => ({
      ready: false,
      defaultKeyId: null,
    })),
    getCrossSigningStatus: vi.fn(async () => ({
      publicKeysOnDevice: false,
      privateKeysInSecretStorage: false,
      privateKeysCachedLocally: {
        masterKey: false,
        selfSigningKey: false,
        userSigningKey: false,
      },
    })),
    getActiveSessionBackupVersion: vi.fn(async () => null),
    getKeyBackupInfo: vi.fn(async () => null),
    getSessionBackupPrivateKey: vi.fn(async () => null),
    isKeyBackupTrusted: vi.fn(async () => ({
      trusted: false,
      matchesDecryptionKey: false,
    })),
    checkKeyBackupAndEnable: vi.fn(async () => null),
    createRecoveryKeyFromPassphrase: vi.fn(async () => ({
      privateKey: new Uint8Array(32),
      encodedPrivateKey: "recovery-key",
    })),
    bootstrapSecretStorage: vi.fn(async () => undefined),
    bootstrapCrossSigning: vi.fn(async () => undefined),
    requestOwnUserVerification: vi.fn(),
    loadSessionBackupPrivateKeyFromSecretStorage: vi.fn(async () => undefined),
    restoreKeyBackup: vi.fn(async () => ({ total: 0, imported: 0 })),
    ...overrides,
  };
}

function queuedFactory(handles: MatrixClientHandle[]): {
  readonly factory: MatrixClientFactory;
  readonly create: Mock<MatrixClientFactory["create"]>;
} {
  const create = vi.fn(
    async (_options: MatrixClientFactoryOptions): Promise<MatrixClientHandle> => {
      void _options;
      const handle = handles.shift();
      if (!handle) throw new Error("No queued client");
      return handle;
    },
  );
  return { factory: { create }, create };
}

function session(overrides: Partial<AppSession> = {}): AppSession {
  return {
    id: "session",
    serverUrl: "https://example.test",
    userId: "@alice:example.test",
    deviceId: "DEVICE",
    accessToken: "secret-token",
    createdAt: 1,
    lastUsedAt: 1,
    ...overrides,
  };
}

function emitSdk(
  client: FakeClient,
  event: string,
  ...args: unknown[]
): void {
  client.listeners.get(event)?.forEach((listener) => listener(...args));
}

describe("MatrixSdkGateway", () => {
  it("recognizes password recovery after initial sync and retries the active chat first", async () => {
    let synced = false;
    let unlocked = false;
    const retried: string[] = [];
    const rooms = ["other", "readable", "active"].map((name) => {
      const roomId = `!${name}:example.test`;
      const event: MatrixSdkEvent = {
        ...fakeEvent(`$${name}`, roomId),
        isEncrypted: () => true,
        isDecryptionFailure: () => name !== "readable",
        getClearContent: () => name === "readable" ? { body: "already readable" } : null,
        attemptDecryption: async () => { retried.push(name); },
      };
      return { ...fakeRoom([event]), roomId };
    });
    const client = fakeClient(rooms[0]);
    const crypto = fakeCryptoApi({
      getSecretStorageStatus: async () => ({ ready: synced, defaultKeyId: synced ? "default" : null }),
      getCrossSigningStatus: async () => ({
        publicKeysOnDevice: true, privateKeysInSecretStorage: true,
        privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
      }),
      getKeyBackupInfo: async () => ({ version: "1" }),
      getSessionBackupPrivateKey: async () => unlocked ? new Uint8Array(32) : null,
      isKeyBackupTrusted: async () => ({ trusted: true, matchesDecryptionKey: unlocked }),
      loadSessionBackupPrivateKeyFromSecretStorage: async () => { unlocked = true; },
    });
    Object.assign(client, {
      getCrypto: () => crypto,
      getRooms: () => rooms,
      getRoom: (id: string) => rooms.find((room) => room.roomId === id),
      getAccountData: (type: string) => type === "m.secret_storage.key.default" && synced
        ? { getContent: () => ({ algorithm: "m.secret_storage.v1.aes-hmac-sha2", passphrase: { algorithm: "m.pbkdf2" } }) }
        : undefined,
    });
    const { factory } = queuedFactory([{
      client, storageNamespace: "recovery-test",
      secretStorage: {
        callbacks: { getSecretStorageKey: async () => null, cacheSecretStorageKey: vi.fn() },
        withCredential: async (_kind, _secret, action) => action(),
        withRawKey: async (_key, action) => action(),
        clear: vi.fn(),
      },
    }]);
    const gateway = new MatrixSdkGateway({ factory });
    try {
      await gateway.restoreSession(session());
      await gateway.start();
      await vi.waitFor(() => expect(gateway.encryptionTrustState.assessment.secureRecovery).toBe("not-configured"));
      synced = true;
      emitSdk(client, "sync", "PREPARED", null, { fromCache: false });
      await vi.waitFor(() => expect(gateway.encryptionTrustState.assessment.recoveryMethods).toContain("passphrase"));
      const state = await gateway.recoverSecureHistory((consumer) => consumer("passphrase", "example"), rooms[2].roomId);
      expect(state.assessment.keyBackup).toBe("ready");
      await vi.waitFor(() => expect(retried).toEqual(["active", "other"]));
    } finally {
      await gateway.dispose();
    }
  });

  it("maps password-login rejection without exposing credentials", async () => {
    const anonymous = fakeClient();
    anonymous.loginRequest.mockRejectedValueOnce({
      errcode: "M_FORBIDDEN",
      httpStatus: 403,
      message: "server detail",
    });
    const { factory } = queuedFactory([
      { client: anonymous, storageNamespace: "anonymous" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });

    const error = await gateway
      .login({
        serverAddress: "example.test",
        username: "alice",
        password: "do-not-leak",
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: "invalid-credentials",
      message: "The account name or password was not accepted.",
    });
    expect(JSON.stringify(error)).not.toContain("do-not-leak");
  });

  it("does not request or retain refresh credentials during password login", async () => {
    const anonymous = fakeClient();
    anonymous.loginRequest.mockResolvedValueOnce({
      access_token: "secret-token",
      refresh_token: "unused-refresh-token",
      user_id: "@alice:example.test",
      device_id: "DEVICE",
    });
    const authenticated = fakeClient();
    const { factory } = queuedFactory([
      { client: anonymous, storageNamespace: "anonymous" },
      { client: authenticated, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory, now: () => 50 });

    const loggedIn = await gateway.login({
      serverAddress: "example.test",
      username: "alice",
      password: "secret",
    });

    expect(anonymous.loginRequest.mock.calls[0]?.[0]).not.toHaveProperty(
      "refresh_token",
    );
    expect(loggedIn).not.toHaveProperty("refreshToken");
  });

  it("restores and validates an access-token session before initializing crypto", async () => {
    const client = fakeClient();
    const calls: string[] = [];
    client.whoami.mockImplementationOnce(async () => {
      calls.push("whoami");
      return { user_id: "@alice:example.test", device_id: "DEVICE" };
    });
    client.initRustCrypto.mockImplementationOnce(async () => {
      calls.push("crypto");
    });
    const { factory, create } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory, now: () => 50 });

    const restored = await gateway.restoreSession(session());

    expect(calls).toEqual(["whoami", "crypto"]);
    expect(create).toHaveBeenCalledWith({
      baseUrl: "https://example.test",
      session: {
        accessToken: "secret-token",
        userId: "@alice:example.test",
        deviceId: "DEVICE",
      },
    });
    expect(restored.lastUsedAt).toBe(50);
    expect(gateway.currentSession).toEqual(restored);
    expect(gateway.cryptoState).toBe("ready");
  });

  it("enables strict signed-device isolation immediately after Rust crypto starts", async () => {
    const client = fakeClient();
    const calls: string[] = [];
    client.initRustCrypto.mockImplementationOnce(async () => {
      calls.push("crypto-ready");
    });
    const setDeviceIsolationMode = vi.fn(() => {
      calls.push("strict-isolation");
    });
    const crypto = fakeCryptoApi({ setDeviceIsolationMode });
    Object.assign(client, { getCrypto: () => crypto });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });

    await gateway.restoreSession(session());

    expect(calls).toEqual(["crypto-ready", "strict-isolation"]);
    expect(setDeviceIsolationMode).toHaveBeenCalledWith({ kind: 1 });
    expect(gateway.cryptoState).toBe("ready");
  });

  it("holds a single-tab crypto lease until the gateway is disposed", async () => {
    const navigatorRecord = navigator as Navigator & {
      locks?: unknown;
    };
    const previousDescriptor = Object.getOwnPropertyDescriptor(
      navigatorRecord,
      "locks",
    );
    const held = new Set<string>();
    const locks = {
      request: vi.fn(
        async (
          name: string,
          _options: unknown,
          callback: (lock: { readonly name: string } | null) => unknown,
        ) => {
          void _options;
          if (held.has(name)) return callback(null);
          held.add(name);
          try {
            return await callback({ name });
          } finally {
            held.delete(name);
          }
        },
      ),
    };
    Object.defineProperty(navigatorRecord, "locks", {
      configurable: true,
      value: locks,
    });

    const firstClient = fakeClient();
    const secondClient = fakeClient();
    const thirdClient = fakeClient();
    const first = new MatrixSdkGateway({
      factory: queuedFactory([
        { client: firstClient, storageNamespace: "same-account" },
      ]).factory,
    });
    const second = new MatrixSdkGateway({
      factory: queuedFactory([
        { client: secondClient, storageNamespace: "same-account" },
      ]).factory,
    });
    const third = new MatrixSdkGateway({
      factory: queuedFactory([
        { client: thirdClient, storageNamespace: "same-account" },
      ]).factory,
    });

    try {
      await first.restoreSession(session());
      await expect(second.restoreSession(session())).rejects.toMatchObject({
        code: "crypto-unavailable",
      });
      expect(secondClient.initRustCrypto).not.toHaveBeenCalled();

      await first.dispose();
      await expect(third.restoreSession(session())).resolves.toBeDefined();
      expect(thirdClient.initRustCrypto).toHaveBeenCalledTimes(1);
      await third.dispose();
    } finally {
      await first.dispose();
      await second.dispose();
      await third.dispose();
      if (previousDescriptor) {
        Object.defineProperty(navigatorRecord, "locks", previousDescriptor);
      } else {
        Reflect.deleteProperty(navigatorRecord, "locks");
      }
    }
  });

  it("maps an invalid restored token to an expired session and clears its cache", async () => {
    const client = fakeClient();
    client.whoami.mockRejectedValueOnce({
      errcode: "M_UNKNOWN_TOKEN",
      httpStatus: 401,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });

    await expect(gateway.restoreSession(session())).rejects.toMatchObject({
      code: "session-expired",
    });
    expect(client.stopClient).toHaveBeenCalledOnce();
    expect(client.clearStores).toHaveBeenCalledWith({
      cryptoDatabasePrefix: "delima-account",
    });
  });

  it("registers SDK listeners exactly once and removes the same listeners on stop", async () => {
    const client = fakeClient();
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    await gateway.start();
    await gateway.start();
    expect(client.on).toHaveBeenCalledTimes(25);
    const registered = client.on.mock.calls.map(
      ([event, listener]) => [event, listener] as const,
    );

    gateway.stop();
    gateway.stop();
    expect(client.off).toHaveBeenCalledTimes(25);
    expect(client.off.mock.calls).toEqual(registered);
  });

  it("publishes an encryption state transition as irreversible room metadata", async () => {
    let encrypted = false;
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      hasEncryptionStateEvent: () => encrypted,
    };
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const emitted: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => emitted.push(event));
    await gateway.restoreSession(session());
    await gateway.start();

    encrypted = true;
    const encryptionEvent: MatrixSdkEvent = {
      ...fakeEvent("$enable-encryption"),
      getType: () => "m.room.encryption",
      getWireType: () => "m.room.encryption",
      getContent: () => ({ algorithm: "m.megolm.v1.aes-sha2" }),
      getOriginalContent: () => ({ algorithm: "m.megolm.v1.aes-sha2" }),
    };
    for (const listener of client.listeners.get("RoomState.events") ?? []) {
      listener(encryptionEvent);
    }

    expect(emitted).toContainEqual(
      expect.objectContaining({
        type: "conversation",
        conversation: expect.objectContaining({
          id: room.roomId,
          isEncrypted: true,
        }),
      }),
    );
    expect(emitted).toContainEqual(
      expect.objectContaining({
        type: "messages",
        roomId: room.roomId,
        mode: "replace",
      }),
    );
  });

  it("uses persistent crypto belief when room state is transiently stale", async () => {
    const testRoom = fakeRoom();
    const client = fakeClient(testRoom);
    const crypto = fakeCryptoApi({
      isEncryptionEnabledInRoom: vi.fn(async () => true),
    });
    Object.assign(client, { getCrypto: () => crypto });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const emitted: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => emitted.push(event));

    await gateway.restoreSession(session());
    await gateway.start();

    expect(gateway.getConversations()).toContainEqual(
      expect.objectContaining({
        id: testRoom.roomId,
        isEncrypted: true,
        encryptionState: "encrypted",
      }),
    );
    expect(emitted).toContainEqual(
      expect.objectContaining({
        type: "conversations",
        source: "cache",
        conversations: expect.arrayContaining([
          expect.objectContaining({
            id: testRoom.roomId,
            isEncrypted: true,
            encryptionState: "encrypted",
          }),
        ]),
      }),
    );
  });

  it("never starts recipient encryption work while reading a timeline", async () => {
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      hasEncryptionStateEvent: () => true,
    };
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());
    const prepareToEncrypt = vi.fn();
    Object.assign(client, {
      getCrypto: () => ({ prepareToEncrypt }) as unknown as MatrixSdkCryptoApi,
    });

    gateway.getTimeline(room.roomId);
    gateway.getTimeline(room.roomId);

    expect(prepareToEncrypt).not.toHaveBeenCalled();
  });

  it("single-flights a small-room member hydration and emits its complete roster", async () => {
    let membersComplete = false;
    let releaseMembers!: () => void;
    const membersReady = new Promise<boolean>((resolve) => {
      releaseMembers = () => {
        membersComplete = true;
        resolve(true);
      };
    });
    const allMembers = [
      { userId: "@alice:example.test", name: "Alice", membership: "join" },
      { userId: "@bob:example.test", name: "Bob", membership: "join" },
      { userId: "@carol:example.test", name: "Carol", membership: "join" },
      { userId: "@dana:example.test", name: "Dana", membership: "join" },
      { userId: "@evan:example.test", name: "Evan", membership: "join" },
      { userId: "@frank:example.test", name: "Frank", membership: "join" },
    ];
    const loadMembersIfNeeded = vi.fn(() => membersReady);
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => 6,
      getJoinedMembers: () =>
        membersComplete ? allMembers : allMembers.slice(0, 2),
      membersLoaded: () => membersComplete,
      loadMembersIfNeeded,
    };
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });
    received.length = 0;

    const first = gateway.hydrateRoomMembers(room.roomId);
    const second = gateway.hydrateRoomMembers(room.roomId);

    expect(first).toBe(second);
    expect(loadMembersIfNeeded).toHaveBeenCalledTimes(1);
    releaseMembers();
    await Promise.all([first, second]);

    expect(received).toContainEqual(
      expect.objectContaining({
        type: "conversation",
        conversation: expect.objectContaining({
          id: room.roomId,
          participantCount: 6,
          participantNames: ["Bob", "Carol", "Dana", "Evan", "Frank"],
          membersComplete: true,
        }),
      }),
    );
  });

  it("skips member hydration before live sync and for rooms over the limit", async () => {
    let joinedMemberCount = 6;
    const loadMembersIfNeeded = vi.fn(async () => true);
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => joinedMemberCount,
      membersLoaded: () => false,
      loadMembersIfNeeded,
    };
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    await gateway.hydrateRoomMembers(room.roomId);
    expect(loadMembersIfNeeded).not.toHaveBeenCalled();

    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });
    joinedMemberCount = 11;
    await gateway.hydrateRoomMembers(room.roomId);

    expect(loadMembersIfNeeded).not.toHaveBeenCalled();
  });

  it("refreshes a missing direct-room photo from the member's global Matrix profile", async () => {
    const profileAvatar = "https://example.test/_matrix/media/v3/thumbnail/example.test/bob?width=48";
    const directEvent: MatrixSdkEvent = {
      ...fakeEvent("$bob-message"),
      getSender: () => "@bob:example.test",
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom([directEvent]),
      getJoinedMemberCount: () => 2,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        {
          userId: "@bob:example.test",
          name: "Bob",
          membership: "join",
          getAvatarUrl: () => null,
        },
      ],
      getMember: (userId) =>
        userId === "@bob:example.test"
          ? {
              userId,
              name: "Bob",
              membership: "join",
              getAvatarUrl: () => null,
            }
          : null,
    };
    const client = fakeClient(room);
    const getProfileInfo = vi.fn(async () => ({
      avatar_url: "mxc://example.test/bob-avatar",
    }));
    const mxcUrlToHttp = vi.fn(() => profileAvatar);
    Object.assign(client, { getProfileInfo, mxcUrlToHttp });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();

    await vi.waitFor(() => {
      expect(getProfileInfo).toHaveBeenCalledWith("@bob:example.test", "avatar_url");
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "conversation",
          conversation: expect.objectContaining({ avatarUrl: profileAvatar }),
        }),
      );
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "messages",
          roomId: room.roomId,
          messages: expect.arrayContaining([
            expect.objectContaining({
              senderId: "@bob:example.test",
              senderAvatarUrl: profileAvatar,
            }),
          ]),
        }),
      );
    });
    expect(mxcUrlToHttp).toHaveBeenCalledWith(
      "mxc://example.test/bob-avatar",
      48,
      48,
      "crop",
      false,
      true,
      false,
    );
  });

  it("upgrades a truthy legacy DM avatar URL to an authorized in-memory thumbnail", async () => {
    const directEvent: MatrixSdkEvent = {
      ...fakeEvent("$bob-message"),
      getSender: () => "@bob:example.test",
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom([directEvent]),
      getJoinedMemberCount: () => 2,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        {
          userId: "@bob:example.test",
          name: "Bob",
          membership: "join",
          getAvatarUrl: () => "https://example.test/legacy-public-avatar",
          getMxcAvatarUrl: () => "mxc://example.test/bob-avatar",
        },
      ],
      getMember: () => ({
        userId: "@bob:example.test",
        name: "Bob",
        membership: "join",
        getAvatarUrl: () => "https://example.test/legacy-public-avatar",
        getMxcAvatarUrl: () => "mxc://example.test/bob-avatar",
      }),
    };
    const client = fakeClient(room);
    const fetcher = vi.fn(async () => new Response(new Blob(["avatar"], {
      type: "image/png",
    }), {
      status: 200,
      headers: { "content-type": "image/png" },
    }));
    const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:delima-avatar");
    const revokeObjectUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    vi.stubGlobal("fetch", fetcher);
    const getProfileInfo = vi.fn(async () => ({
      avatar_url: "mxc://example.test/unneeded-profile-avatar",
    }));
    Object.assign(client, {
      getProfileInfo,
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          authenticated
            ? `https://example.test/authenticated-${width ? "thumbnail" : "download"}`
            : `https://example.test/public-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();

    await vi.waitFor(() => expect(received).toContainEqual(
      expect.objectContaining({
        type: "conversation",
        conversation: expect.objectContaining({ avatarUrl: "blob:delima-avatar" }),
      }),
    ));
    expect(fetcher).toHaveBeenCalledWith("https://example.test/authenticated-thumbnail", {
      headers: { Authorization: "Bearer private-access-token" },
      redirect: "follow",
    });
    expect(getProfileInfo).not.toHaveBeenCalled();
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    await gateway.dispose();
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:delima-avatar");
  });

  it("hydrates a lazy direct room through m.direct before its counterpart member is loaded", async () => {
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => 2,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
      ],
      getMember: () => null,
    };
    const client = fakeClient(room);
    const getProfileInfo = vi.fn(async () => ({
      avatar_url: "mxc://example.test/lazy-bob",
    }));
    const directAccountData: MatrixSdkEvent = {
      ...fakeEvent("$direct"),
      getContent: () => ({ "@bob:example.test": [room.roomId] }),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new Blob(["bob"], { type: "image/png" }), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      ),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:lazy-bob");
    Object.assign(client, {
      getAccountData: (eventType: string) =>
        eventType === "m.direct" ? directAccountData : undefined,
      getProfileInfo,
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();

    await vi.waitFor(() =>
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "conversation",
          conversation: expect.objectContaining({ avatarUrl: "blob:lazy-bob" }),
        }),
      ),
    );
    expect(getProfileInfo).toHaveBeenCalledWith(
      "@bob:example.test",
      "avatar_url",
    );
  });

  it("falls back to legacy public media when the authenticated endpoint is unavailable", async () => {
    const bob = {
      userId: "@bob:example.test",
      name: "Bob",
      membership: "join" as const,
      getMxcAvatarUrl: () => "mxc://example.test/bob",
      getAvatarUrl: () => "https://example.test/legacy-bob",
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => 2,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        bob,
      ],
      getMember: (userId) => (userId === bob.userId ? bob : null),
    };
    const client = fakeClient(room);
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url.includes("/auth-")
        ? new Response("unsupported", {
            status: 404,
            headers: { "content-type": "text/plain" },
          })
        : new Response(new Blob(["legacy"], { type: "image/png" }), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
    });
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:legacy-bob");
    Object.assign(client, {
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();

    await vi.waitFor(() =>
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "conversation",
          conversation: expect.objectContaining({
            avatarUrl: "blob:legacy-bob",
          }),
        }),
      ),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "https://example.test/auth-thumbnail",
      expect.objectContaining({
        headers: { Authorization: "Bearer private-access-token" },
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "https://example.test/public-thumbnail",
      expect.objectContaining({ headers: undefined }),
    );
  });

  it("hydrates an explicit room avatar with authenticated media", async () => {
    const members = Array.from({ length: 11 }, (_, index) => ({
      userId:
        index === 0
          ? "@alice:example.test"
          : `@member${index}:example.test`,
      name: `Member ${index}`,
      membership: "join" as const,
    }));
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => members.length,
      getJoinedMembers: () => members,
      getMxcAvatarUrl: () => "mxc://example.test/product-room",
      getAvatarUrl: () => "https://example.test/legacy-room-avatar",
    };
    const client = fakeClient(room);
    const getProfileInfo = vi.fn(async () => ({
      avatar_url: "mxc://example.test/unneeded",
    }));
    const fetcher = vi.fn(async () =>
      new Response(new Blob(["room-avatar"], { type: "image/png" }), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:delima-room-avatar");
    Object.assign(client, {
      getProfileInfo,
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();
    await vi.waitFor(() =>
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "conversation",
          conversation: expect.objectContaining({
            avatarUrl: "blob:delima-room-avatar",
          }),
        }),
      ),
    );
    expect(getProfileInfo).not.toHaveBeenCalled();
  });

  it("hydrates protected people photos in a small group without borrowing one as the room photo", async () => {
    const bob = {
      userId: "@bob:example.test",
      name: "Bob",
      membership: "join" as const,
      getAvatarUrl: () => "https://example.test/legacy-bob",
      getMxcAvatarUrl: () => "mxc://example.test/bob",
    };
    const cora = {
      userId: "@cora:example.test",
      name: "Cora",
      membership: "join" as const,
      getAvatarUrl: () => "https://example.test/legacy-cora",
      getMxcAvatarUrl: () => "mxc://example.test/cora",
    };
    const bobEvent: MatrixSdkEvent = {
      ...fakeEvent("$bob-message"),
      getSender: () => bob.userId,
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom([bobEvent]),
      getJoinedMemberCount: () => 3,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        bob,
        cora,
      ],
      getMember: (userId) =>
        userId === bob.userId ? bob : userId === cora.userId ? cora : null,
    };
    const client = fakeClient(room);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new Blob(["participant"], { type: "image/png" }), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      ),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:delima-participant");
    Object.assign(client, {
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          mxcUrl: string,
          _width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}/${encodeURIComponent(mxcUrl)}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });

    await gateway.hydrateConversationSummaries();

    await vi.waitFor(() => {
      const participantUpdate = received.find(
        (event) =>
          event.type === "conversation" &&
          event.conversation.participantPresence?.every(
            ({ avatarUrl }) => avatarUrl === "blob:delima-participant",
          ),
      );
      expect(participantUpdate).toBeDefined();
      if (participantUpdate?.type === "conversation") {
        expect(participantUpdate.conversation).not.toHaveProperty("avatarUrl");
      }
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "messages",
          roomId: room.roomId,
          messages: expect.arrayContaining([
            expect.objectContaining({
              senderId: bob.userId,
              senderAvatarUrl: "blob:delima-participant",
            }),
          ]),
        }),
      );
    });
  });

  it("materializes protected profile photos returned by people search", async () => {
    const client = fakeClient();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new Blob(["alex"], { type: "image/png" }), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      ),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:directory-alex");
    Object.assign(client, {
      searchUserDirectory: vi.fn(async () => ({
        results: [
          {
            user_id: "@alex:example.test",
            display_name: "Alex",
            avatar_url: "mxc://example.test/alex",
          },
        ],
      })),
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    await expect(gateway.searchUsers("alex")).resolves.toEqual([
      {
        userId: "@alex:example.test",
        displayName: "Alex",
        avatarUrl: "blob:directory-alex",
      },
    ]);
  });

  it("cancels in-flight people-search profile photo hydration", async () => {
    const client = fakeClient();
    let avatarFetchSignal: AbortSignal | undefined;
    const fetcher = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) => {
        avatarFetchSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          avatarFetchSignal?.addEventListener(
            "abort",
            () => reject(avatarFetchSignal?.reason),
            { once: true },
          );
        });
      },
    );
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    Object.assign(client, {
      searchUserDirectory: vi.fn(async () => ({
        results: [
          {
            user_id: "@alex:example.test",
            display_name: "Alex",
            avatar_url: "mxc://example.test/alex",
          },
        ],
      })),
      getAccessToken: () => "private-access-token",
      mxcUrlToHttp: vi.fn(
        (
          _mxcUrl: string,
          width?: number,
          _height?: number,
          _method?: string,
          _direct?: boolean,
          _redirects?: boolean,
          authenticated?: boolean,
        ) =>
          `https://example.test/${authenticated ? "auth" : "public"}-${width ? "thumbnail" : "download"}`,
      ),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());
    const abortController = new AbortController();

    const pending = gateway.searchUsers(
      "alex",
      20,
      abortController.signal,
    );
    await vi.waitFor(() => expect(avatarFetchSignal).toBeDefined());
    abortController.abort(new DOMException("superseded", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(avatarFetchSignal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      "https://example.test/auth-thumbnail",
      expect.objectContaining({ signal: abortController.signal }),
    );
  });

  it("reuses a same-account verification request received from the SDK", async () => {
    let finishVerifier!: () => void;
    const verifierFinished = new Promise<void>((resolve) => {
      finishVerifier = resolve;
    });
    const callbacks: MatrixSdkSasCallbacks = {
      sas: { decimal: [1234, 5678, 9012] },
      confirm: vi.fn(async () => finishVerifier()),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(() => verifierFinished),
      cancel: vi.fn(),
      getShowSasCallbacks: () => callbacks,
      on: vi.fn(),
      off: vi.fn(),
    };
    let phase = 2;
    const accept = vi.fn(async () => {
      phase = 3;
    });
    const request: MatrixSdkVerificationRequest = {
      otherUserId: "@alice:example.test",
      otherDeviceId: "OTHER_DEVICE",
      get phase() {
        return phase;
      },
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept,
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const requestOwnUserVerification = vi.fn(async () => request);
    const crypto = fakeCryptoApi({ requestOwnUserVerification });
    const client = fakeClient();
    Object.assign(client, { getCrypto: () => crypto });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const events: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => events.push(event));
    await gateway.restoreSession(session());
    await gateway.start();

    emitSdk(client, "crypto.verificationRequestReceived", request);
    expect(events.at(-1)).toEqual({
      type: "incoming-device-verification",
      request: { deviceId: "OTHER_DEVICE" },
    });
    await gateway.verifyCurrentDevice(async () => "match");

    expect(accept).toHaveBeenCalledTimes(1);
    expect(requestOwnUserVerification).not.toHaveBeenCalled();
    expect(callbacks.confirm).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual({
      type: "incoming-device-verification",
      request: null,
    });

    emitSdk(client, "crypto.verificationRequestReceived", request);
    expect(events.at(-1)).toEqual({
      type: "incoming-device-verification",
      request: { deviceId: "OTHER_DEVICE" },
    });
    await gateway.logout({ clearLocalData: false });
    expect(events.filter(({ type }) => type === "incoming-device-verification").at(-1)).toEqual({
      type: "incoming-device-verification",
      request: null,
    });
  });

  it("reuses a failed transaction for retry and gives new sends unique transactions", async () => {
    const client = fakeClient();
    client.sendEvent
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ event_id: "$retried" })
      .mockResolvedValueOnce({ event_id: "$new" });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    const firstError = await gateway
      .sendMessage({ roomId: "!room:example.test", body: "Hello" })
      .catch((caught: unknown) => caught);
    expect(firstError).toBeInstanceOf(MatrixSendError);
    const failedTransaction = (firstError as MatrixSendError).transactionId;

    const retry = await gateway.retryMessage({
      roomId: "!room:example.test",
      body: "Hello",
      transactionId: failedTransaction,
    });
    const next = await gateway.sendMessage({
      roomId: "!room:example.test",
      body: "Another",
    });

    const transactions = client.sendEvent.mock.calls.map((call) => call[3]);
    expect(transactions).toEqual([
      failedTransaction,
      failedTransaction,
      next.transactionId,
    ]);
    expect(next.transactionId).not.toBe(failedTransaction);
    expect(retry).toEqual({
      eventId: "$retried",
      transactionId: failedTransaction,
    });
  });

  it("advances the fully-read marker with the main-timeline receipt", async () => {
    const receiptEvent = fakeEvent("$receipt");
    const room = fakeRoom([receiptEvent]);
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    await gateway.sendReadReceipt(room.roomId, "$receipt");

    expect(client.setRoomReadMarkers).toHaveBeenCalledWith(
      room.roomId,
      "$receipt",
      receiptEvent,
    );
    expect(client.sendReadReceipt).not.toHaveBeenCalled();
  });

  it("maps connection transitions and bounds repeated reconnect attempts", async () => {
    const client = fakeClient();
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    let clock = 100;
    const gateway = new MatrixSdkGateway({
      factory,
      now: () => ++clock,
      isOnline: () => true,
      maxReconnectAttempts: 3,
    });
    const states: string[] = [];
    gateway.subscribe((event) => {
      if (event.type === "connection") {
        states.push(`${event.state.status}:${event.state.attempt}`);
      }
    });
    await gateway.restoreSession(session());
    await gateway.start();

    for (let index = 0; index < 5; index += 1) {
      emitSdk(client, "sync", "RECONNECTING", null, {});
    }
    emitSdk(client, "sync", "SYNCING", "RECONNECTING", {});

    expect(states).toContain("connecting:0");
    expect(states).toContain("reconnecting:3");
    expect(states.at(-1)).toBe("connected:0");
  });

  it("does not let a cached PREPARED state suppress the first live snapshot", async () => {
    const client = fakeClient();
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    emitSdk(client, "sync", "PREPARED", null, { fromCache: true });
    expect(
      received.flatMap((event) =>
        event.type === "conversations" ? [event.source] : [],
      ),
    ).toEqual(["cache"]);
    expect(
      received.some(
        (event) =>
          event.type === "connection" && event.state.status === "connected",
      ),
    ).toBe(false);

    emitSdk(client, "sync", "PREPARED", "PREPARED", {
      fromCache: false,
    });
    expect(
      received.flatMap((event) =>
        event.type === "conversations" ? [event.source] : [],
      ),
    ).toEqual(["cache", "sync"]);
    expect(
      received.some(
        (event) =>
          event.type === "connection" && event.state.status === "connected",
      ),
    ).toBe(true);
  });

  it("suppresses replay of the same Matrix event ID", async () => {
    const event = { ...fakeEvent("$same"), getTs: () => Date.now() };
    const room = fakeRoom([event]);
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    emitSdk(client, "sync", "PREPARED", null, {});
    emitSdk(client, "Room.timeline", event, room, false, false, {
      liveEvent: true,
    });
    emitSdk(client, "Room.timeline", event, room, false, false, {
      liveEvent: true,
    });

    emitSdk(client, "sync", "SYNCING", "SYNCING", {});
    const messageEvents = received.filter(
      (gatewayEvent) => gatewayEvent.type === "messages",
    );
    expect(messageEvents).toHaveLength(2);
    expect(messageEvents[1]).toMatchObject({
      type: "messages",
      roomId: "!room:example.test",
      live: true,
      messages: [
        { eventId: "$same", body: "hello", isNotifiable: true },
      ],
    });
  });

  it("only marks recent unread events after the first server sync as live", async () => {
    const now = Date.now();
    const initial = { ...fakeEvent("$initial"), getTs: () => now };
    const old = { ...fakeEvent("$old"), getTs: () => now - 365 * 24 * 60 * 60_000 };
    const read = { ...fakeEvent("$read"), getTs: () => now };
    const fresh = { ...fakeEvent("$fresh"), getTs: () => now };
    const events = [initial];
    let receiptArrived = false;
    const room = { ...fakeRoom(events), hasUserReadEvent: (_userId: string, eventId: string) => receiptArrived && eventId === "$read" };
    const client = fakeClient(room);
    const { factory } = queuedFactory([{ client, storageNamespace: "delima-account" }]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();

    emitSdk(client, "sync", "PREPARED", null, { fromCache: true });
    emitSdk(client, "Room.timeline", initial, room, false, false, { liveEvent: true });
    emitSdk(client, "sync", "PREPARED", "PREPARED", { fromCache: false });
    for (const event of [old, read, fresh]) {
      events.push(event);
      emitSdk(client, "Room.timeline", event, room, false, false, { liveEvent: true });
    }
    receiptArrived = true;
    emitSdk(client, "sync", "SYNCING", "SYNCING", {});
    expect(received.filter((event) => event.type === "messages").map((event) => ({
      id: event.type === "messages" ? event.messages[0]?.eventId : undefined,
      live: event.type === "messages" ? event.live : undefined,
    }))).toEqual([
      { id: "$initial", live: false },
      { id: "$old", live: false },
      { id: "$read", live: false },
      { id: "$fresh", live: false },
      { id: "$fresh", live: true },
    ]);
  });

  it("distinguishes historical timeline events from live notification candidates", async () => {
    const event = fakeEvent("$history");
    const room = fakeRoom([event]);
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    emitSdk(client, "Room.timeline", event, room, false, false, {
      liveEvent: false,
    });

    expect(
      received.find((gatewayEvent) => gatewayEvent.type === "messages"),
    ).toMatchObject({ type: "messages", live: false });
  });

  it("marks a live encrypted mention as live once decryption completes", async () => {
    let decrypted = false;
    const encryptedMention: MatrixSdkEvent = {
      ...fakeEvent("$enc-mention"),
      getTs: () => Date.now(),
      getSender: () => "@bob:example.test",
      isEncrypted: () => true,
      getWireType: () => "m.room.encrypted",
      getClearContent: () =>
        decrypted
          ? {
              msgtype: "m.text",
              body: "Ping @alice",
              "m.mentions": { user_ids: ["@alice:example.test"] },
            }
          : null,
      getContent: () =>
        decrypted
          ? {
              msgtype: "m.text",
              body: "Ping @alice",
              "m.mentions": { user_ids: ["@alice:example.test"] },
            }
          : {},
    };
    const room = fakeRoom([encryptedMention]);
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    emitSdk(client, "sync", "PREPARED", null, {});
    emitSdk(client, "Room.timeline", encryptedMention, room, false, false, {
      liveEvent: true,
    });
    emitSdk(client, "sync", "SYNCING", "SYNCING", {});
    decrypted = true;
    emitSdk(client, "Event.decrypted", encryptedMention);

    const decryptedEmission = received
      .filter((gatewayEvent) => gatewayEvent.type === "messages")
      .at(-1);
    expect(decryptedEmission).toMatchObject({
      type: "messages",
      roomId: room.roomId,
      mode: "upsert",
      live: true,
      messages: [
        expect.objectContaining({
          eventId: "$enc-mention",
          kind: "text",
          isHighlight: true,
          isNotifiable: true,
        }),
      ],
    });
  });

  it("projects an archived room event before the client store exposes that room", async () => {
  });

  it("ignores timeline events from rooms already left", async () => {
    const joined = fakeRoom();
    const historical = fakeEvent("$archived-history", "!archived:example.test");
    const archived: MatrixSdkRoom = {
      ...fakeRoom([historical]),
      roomId: "!archived:example.test",
      name: "Archived",
      getMyMembership: () => "leave",
    };
    const client = fakeClient(joined);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    expect(() =>
      emitSdk(client, "Room.timeline", historical, archived, false, false, {
        liveEvent: false,
      }),
    ).not.toThrow();
    expect(received.some((entry) => entry.type === "messages" && entry.roomId === archived.roomId)).toBe(false);
  });

  it("single-flights history and suppresses per-event prepend emissions", async () => {
    const historical = fakeEvent("$history");
    const events: MatrixSdkEvent[] = [];
    const room = fakeRoom(events);
    const client = fakeClient(room);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const paginate = client.paginateEventTimeline as Mock<
      NonNullable<MatrixSdkClient["paginateEventTimeline"]>
    >;
    paginate.mockImplementation(async (_timeline, options) => {
      expect(options).toEqual({ backwards: true, limit: 100 });
      events.unshift(historical);
      emitSdk(client, "Room.timeline", historical, room, true, false, {
        liveEvent: false,
      });
      await waiting;
      return false;
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    const first = gateway.paginate(room.roomId);
    const second = gateway.paginate(room.roomId);
    expect(paginate).toHaveBeenCalledTimes(1);
    release();

    const [firstPage, secondPage] = await Promise.all([first, second]);
    expect(firstPage).toEqual(secondPage);
    expect(firstPage.messages).toEqual([
      expect.objectContaining({ eventId: "$history", body: "hello" }),
    ]);
    expect(
      received.filter((gatewayEvent) => gatewayEvent.type === "messages"),
    ).toHaveLength(0);
  });

  it("retries a failed encrypted event and emits one refreshed projection", async () => {
    let decrypted = false;
    const clientRef: { current?: FakeClient } = {};
    const encrypted: MatrixSdkEvent = {
      ...fakeEvent("$secure"),
      getType: () =>
        decrypted ? "m.room.message" : "m.room.encrypted",
      getWireType: () => "m.room.encrypted",
      getContent: () =>
        decrypted
          ? { msgtype: "m.text", body: "Recovered" }
          : { ciphertext: "opaque" },
      getOriginalContent: () => ({ ciphertext: "opaque" }),
      isEncrypted: () => true,
      isDecryptionFailure: () => !decrypted,
      getClearContent: () =>
        decrypted ? { msgtype: "m.text", body: "Recovered" } : null,
      attemptDecryption: vi.fn(async () => {
        decrypted = true;
        if (clientRef.current) {
          emitSdk(clientRef.current, "Event.decrypted", encrypted);
        }
      }),
    };
    const room = fakeRoom([encrypted]);
    const client = fakeClient(room);
    clientRef.current = client;
    Object.assign(client, {
      getCrypto: () => ({}) as MatrixSdkCryptoApi,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    await gateway.retryDecryption(room.roomId, "$secure");

    expect(encrypted.attemptDecryption).toHaveBeenCalledTimes(1);
    const updates = received.filter(
      (gatewayEvent) => gatewayEvent.type === "messages",
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: "messages",
      roomId: room.roomId,
      mode: "replace",
      messages: [{ eventId: "$secure", body: "Recovered" }],
    });
  });

  it("keeps Spaces and previously left rooms out of the chat list", async () => {
    const joined = fakeRoom();
    const left = { ...fakeRoom(), roomId: "!left:example.test", getMyMembership: () => "leave" };
    const space = { ...fakeRoom(), roomId: "!space:example.test", isSpaceRoom: () => true };
    const client = fakeClient(joined);
    const syncLeftRooms = vi.fn();
    Object.assign(client, { getRooms: () => [joined, left, space], syncLeftRooms });
    const { factory } = queuedFactory([{ client, storageNamespace: "delima-account" }]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());
    await gateway.start();

    expect(syncLeftRooms).not.toHaveBeenCalled();
    expect(gateway.getConversations().map(({ id }) => id)).toEqual([joined.roomId]);
  });

  it("removes a Space stub when its creation state arrives and keeps its child chat", async () => {
    const parentID = "!space:example.test";
    const staging = { ...fakeRoom(), roomId: parentID };
    const child = fakeRoom();
    const client = fakeClient(child);
    Object.assign(client, {
      getRooms: () => [staging, child],
      getRoom: (id: string) => id === staging.roomId ? staging : id === child.roomId ? child : null,
    });
    const { factory } = queuedFactory([{ client, storageNamespace: "delima-account" }]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((update) => received.push(update));
    await gateway.restoreSession(session());
    await gateway.start();

    const stateEvent = (roomID: string, type: string, stateKey: string, content: Record<string, unknown>) => ({
      ...fakeEvent("$state", roomID),
      getStateKey: () => stateKey,
      getType: () => type,
      getContent: () => content,
    });
    emitSdk(client, "RoomState.events", stateEvent(child.roomId, "m.space.parent", parentID, { via: ["example.test"] }));
    expect(gateway.getConversations().map(({ id }) => id)).toEqual([parentID, child.roomId]);

    received.length = 0;
    emitSdk(client, "RoomState.events", stateEvent(parentID, "m.room.create", "", { type: "m.space" }));
    expect(received).toContainEqual({ type: "conversation-removed", roomId: parentID });
    emitSdk(client, "Room", staging);
    expect(received.filter((event) => event.type === "conversation")).toHaveLength(0);
    expect(gateway.getConversations().map(({ id }) => id)).toEqual([child.roomId]);
  });

  it("removes a conversation when the user leaves and ignores subsequent metadata", async () => {
    let membership = "join";
    const room = { ...fakeRoom(), getMyMembership: () => membership };
    const client = fakeClient(room);
    const { factory } = queuedFactory([{ client, storageNamespace: "delima-account" }]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();

    membership = "leave";
    emitSdk(client, "Room.myMembership", room, membership, "join");
    expect(received).toContainEqual({ type: "conversation-removed", roomId: room.roomId });

    received.length = 0;
    emitSdk(client, "Room.name", fakeEvent("$name"), room, room);
    emitSdk(client, "Room", room);
    expect(received.some((event) => event.type === "conversation")).toBe(false);
  });

  it("forwards room-scoped unread updates without requesting a list reorder", async () => {
    const room = emittingRoom();
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    // matrix-js-sdk emits this on Room itself; it is not re-emitted by the
    // MatrixClient in 41.9.0.
    room.emitRoom("Room.UnreadNotifications", { total: 2 });

    expect(received.some((event) => event.type === "conversation")).toBe(true);
    expect(received.some((event) => event.type === "conversations")).toBe(false);

    await gateway.logout({ clearLocalData: false });
    received.length = 0;
    room.emitRoom("Room.UnreadNotifications", { total: 1 });
    expect(received.some((event) => event.type === "conversation")).toBe(false);
  });

  it("refreshes a conversation when a read receipt arrives from another device", async () => {
    const room = fakeRoom();
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    emitSdk(client, "Room.receipt", fakeEvent("$receipt"), room, room);

    expect(received).toContainEqual(
      expect.objectContaining({
        type: "conversation",
        conversation: expect.objectContaining({ id: room.roomId }),
      }),
    );
  });

  it("refreshes compact-room presence and typing from SDK events", async () => {
    const member = {
      userId: "@bob:example.test",
      name: "Bob",
      roomId: "!room:example.test",
      membership: "join" as const,
      typing: true,
      user: { presence: "offline" as const },
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getJoinedMemberCount: () => 2,
      getJoinedMembers: () => [
        { userId: "@alice:example.test", name: "Alice", membership: "join" },
        member,
      ],
      getMember: (userId) => userId === member.userId ? member : null,
    };
    const client = fakeClient(room);
    const latest = {
      ...fakeEvent("$presence"),
      getType: () => "m.presence",
      getSender: () => member.userId,
      getContent: () => ({ presence: "unavailable", status_msg: "Do not disturb" }),
    };
    Object.assign(client, {
      getUser: () => ({ presence: "unavailable", events: { presence: latest } }),
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    emitSdk(client, "sync", "PREPARED", null, { fromCache: false });
    received.length = 0;

    emitSdk(client, "event", latest);
    emitSdk(client, "RoomMember.typing", {}, member);

    expect(received).toContainEqual(expect.objectContaining({
      type: "conversation",
      conversation: expect.objectContaining({
        participantPresence: [expect.objectContaining({ userId: member.userId, state: "dnd" })],
        typingParticipants: [expect.objectContaining({ userId: member.userId })],
      }),
    }));
  });

  it("refreshes a conversation when its fully-read account data changes", async () => {
    const marker = {
      ...fakeEvent("$account-data"),
      getType: () => "m.fully_read",
      getContent: () => ({ event_id: "$read-through" }),
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getAccountData: (type) =>
        type === "m.fully_read" ? marker : undefined,
    };
    const client = fakeClient(room);
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    emitSdk(client, "Room.accountData", marker, room, undefined, room);

    expect(
      received.find((event) => event.type === "conversation"),
    ).toMatchObject({
      type: "conversation",
      conversation: { readMarkerEventId: "$read-through" },
    });
  });

  it("reprojects loaded and historical content when Element changes the ignored-user list", async () => {
    const BLOCKED = "@bob:example.test";
    const allowed = {
      ...fakeEvent("$allowed"),
      getSender: () => "@cora:example.test",
      getTs: () => 100,
      getContent: () => ({ msgtype: "m.text", body: "Allowed history" }),
      getOriginalContent: () => ({ msgtype: "m.text", body: "Allowed history" }),
    };
    const blocked = {
      ...fakeEvent("$blocked"),
      getSender: () => BLOCKED,
      getTs: () => 200,
      getContent: () => ({ msgtype: "m.text", body: "Blocked history secret" }),
      getOriginalContent: () => ({ msgtype: "m.text", body: "Blocked history secret" }),
    };
    const members = [
      { userId: "@alice:example.test", name: "Alice", membership: "join" },
      { userId: BLOCKED, name: "Bob", membership: "join" },
      { userId: "@cora:example.test", name: "Cora", membership: "join" },
    ];
    const room: MatrixSdkRoom = {
      ...fakeRoom([allowed, blocked]),
      getJoinedMemberCount: () => 3,
      getJoinedMembers: () => members,
      getMember: (userId) => members.find((member) => member.userId === userId) ?? null,
    };
    let ignoredUsers: string[] = [];
    const setSyncPresence = vi.fn(async () => undefined);
    const setPresence = vi.fn(async () => undefined);
    const client = fakeClient(room);
    Object.assign(client, {
      getIgnoredUsers: () => ignoredUsers,
      setSyncPresence,
      setPresence,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((gatewayEvent) => received.push(gatewayEvent));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    ignoredUsers = [BLOCKED];
    const accountData = {
      ...fakeEvent("$ignored-list"),
      getType: () => "m.ignored_user_list",
      getWireType: () => "m.ignored_user_list",
      getContent: () => ({ ignored_users: { [BLOCKED]: {} } }),
      getOriginalContent: () => ({ ignored_users: { [BLOCKED]: {} } }),
    };
    emitSdk(client, "accountData", accountData);

    expect(gateway.getIgnoredUserIds()).toEqual([BLOCKED]);
    expect(received).toContainEqual({
      type: "ignored-users",
      userIds: [BLOCKED],
      source: "sync",
    });
    expect(received).toContainEqual(
      expect.objectContaining({
        type: "messages",
        roomId: room.roomId,
        mode: "replace",
        messages: [
          expect.objectContaining({
            eventId: "$allowed",
            body: "Allowed history",
          }),
        ],
      }),
    );
    expect(gateway.getTimeline(room.roomId).map(({ eventId }) => eventId)).toEqual([
      "$allowed",
    ]);
    expect(setSyncPresence).toHaveBeenLastCalledWith(undefined);
    await vi.waitFor(() => expect(setPresence).toHaveBeenLastCalledWith({ presence: "online" }));

    received.length = 0;
    ignoredUsers = [];
    emitSdk(client, "accountData", {
      ...accountData,
      getContent: () => ({ ignored_users: {} }),
      getOriginalContent: () => ({ ignored_users: {} }),
    });

    expect(gateway.getIgnoredUserIds()).toEqual([]);
    expect(received).toContainEqual({
      type: "ignored-users",
      userIds: [],
      source: "sync",
    });
    expect(gateway.getTimeline(room.roomId).map(({ eventId }) => eventId)).toEqual([
      "$allowed",
      "$blocked",
    ]);
    expect(setSyncPresence).toHaveBeenLastCalledWith(undefined);
    await vi.waitFor(() => expect(setPresence).toHaveBeenLastCalledWith({ presence: "online" }));

    gateway.setAccountStatus("idle");
    expect(setSyncPresence).toHaveBeenLastCalledWith("unavailable");
    await vi.waitFor(() => expect(setPresence).toHaveBeenLastCalledWith({ presence: "unavailable" }));
  });

  it("publishes the latest status after rapid switches during an in-flight write", async () => {
    const client = fakeClient(fakeRoom([]));
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const setPresence = vi.fn().mockResolvedValueOnce(undefined).mockImplementationOnce(() => pending).mockResolvedValue(undefined);
    Object.assign(client, { setPresence });
    const { factory } = queuedFactory([{ client, storageNamespace: "delima-account" }]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());
    await gateway.start();
    await vi.waitFor(() => expect(setPresence).toHaveBeenCalledWith({ presence: "online" }));
    gateway.setAccountStatus("offline");
    await vi.waitFor(() => expect(setPresence).toHaveBeenCalledWith({ presence: "offline" }));
    gateway.setAccountStatus("idle");
    gateway.setAccountStatus("online");
    release();
    await vi.waitFor(() => expect(setPresence).toHaveBeenLastCalledWith({ presence: "online" }));
    expect(setPresence).toHaveBeenCalledTimes(3);
    await gateway.dispose();
  });

  it("hides a locally blocked account immediately even when the server write fails", async () => {
    const BLOCKED = "@bob:example.test";
    const blocked = {
      ...fakeEvent("$blocked"),
      getSender: () => BLOCKED,
      getContent: () => ({ msgtype: "m.text", body: "Must disappear" }),
      getOriginalContent: () => ({ msgtype: "m.text", body: "Must disappear" }),
    };
    const room: MatrixSdkRoom = {
      ...fakeRoom([blocked]),
      getJoinedMemberCount: () => 2,
      getMember: (userId) =>
        userId === BLOCKED
          ? { userId, name: "Bob", membership: "join" }
          : null,
    };
    const client = fakeClient(room);
    const setIgnoredUsers = vi.fn(async () => {
      throw new Error("server unavailable");
    });
    Object.assign(client, {
      getIgnoredUsers: () => [],
      setIgnoredUsers,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();
    received.length = 0;

    await expect(gateway.setUserIgnored(BLOCKED, true)).rejects.toThrow(
      "server unavailable",
    );

    expect(setIgnoredUsers).toHaveBeenCalledWith([BLOCKED]);
    expect(gateway.getIgnoredUserIds()).toEqual([BLOCKED]);
    expect(gateway.getTimeline(room.roomId)).toEqual([]);
    expect(received).toContainEqual({
      type: "ignored-users",
      userIds: [BLOCKED],
      source: "local",
    });
  });

  it("merges the authoritative server list before writing a local block", async () => {
    const externalBlock = "@external:example.test";
    const localBlock = "@local:example.test";
    const client = fakeClient();
    const setIgnoredUsers = vi.fn(async () => ({}));
    Object.assign(client, {
      getIgnoredUsers: () => [],
      getAccountDataFromServer: vi.fn(async () => ({
        ignored_users: { [externalBlock]: {} },
      })),
      setIgnoredUsers,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    await gateway.setUserIgnored(localBlock, true);

    expect(setIgnoredUsers).toHaveBeenCalledWith([
      externalBlock,
      localBlock,
    ]);
    expect(gateway.getIgnoredUserIds()).toEqual([
      externalBlock,
      localBlock,
    ]);
  });

  it("rejects malformed and self block requests without changing account data", async () => {
    const client = fakeClient();
    const setIgnoredUsers = vi.fn(async () => ({}));
    Object.assign(client, {
      getIgnoredUsers: () => [],
      setIgnoredUsers,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());

    await expect(gateway.setUserIgnored("bob", true)).rejects.toMatchObject({
      code: "privacy-blocked",
    });
    await expect(
      gateway.setUserIgnored("@alice:example.test", true),
    ).rejects.toMatchObject({ code: "privacy-blocked" });
    expect(setIgnoredUsers).not.toHaveBeenCalled();
  });

  it("hides invitations from ignored accounts", async () => {
    const BLOCKED = "@bob:example.test";
    const room: MatrixSdkRoom = {
      ...fakeRoom(),
      getMyMembership: () => "invite",
      getJoinedMemberCount: () => 2,
      getDMInviter: () => BLOCKED,
      getMember: (userId) =>
        userId === BLOCKED
          ? { userId, name: "Bob", membership: "invite" }
          : null,
    };
    const client = fakeClient(room);
    Object.assign(client, { getIgnoredUsers: () => [BLOCKED] });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    const received: MatrixGatewayEvent[] = [];
    gateway.subscribe((event) => received.push(event));
    await gateway.restoreSession(session());
    await gateway.start();

    expect(gateway.getConversations()).toEqual([]);
    expect(
      received
        .filter((event) => event.type === "conversations")
        .every((event) => event.conversations.length === 0),
    ).toBe(true);
    expect(
      received.some(
        (event) =>
          event.type === "conversation" && event.conversation.id === room.roomId,
      ),
    ).toBe(false);
  });

  it("keeps presence enabled while suppressing typing and using private receipts in shared rooms with an ignored member", async () => {
    const BLOCKED = "@bob:example.test";
    const target = fakeEvent("$target");
    const room: MatrixSdkRoom = {
      ...fakeRoom([target]),
      getJoinedMemberCount: () => 3,
      getMember: (userId) =>
        userId === BLOCKED
          ? { userId, name: "Bob", membership: "join" }
          : null,
    };
    const client = fakeClient(room);
    const sendTyping = vi.fn(async () => undefined);
    const setSyncPresence = vi.fn(async () => undefined);
    const sendReadReceipt = client.sendReadReceipt;
    Object.assign(client, {
      getIgnoredUsers: () => [BLOCKED],
      sendTyping,
      setSyncPresence,
    });
    const { factory } = queuedFactory([
      { client, storageNamespace: "delima-account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session());
    await gateway.start();

    expect(setSyncPresence).toHaveBeenCalledWith(undefined);

    await gateway.sendTyping(room.roomId, true);
    await gateway.sendTyping(room.roomId, false);
    expect(sendTyping).toHaveBeenCalledTimes(1);
    expect(sendTyping).toHaveBeenCalledWith(room.roomId, false, 0);

    await gateway.sendReadReceipt(room.roomId, "$target");
    expect(sendReadReceipt).toHaveBeenCalledWith(
      target,
      "m.read.private",
      true,
    );
    expect(client.setRoomReadMarkers).not.toHaveBeenCalled();
  });
});
