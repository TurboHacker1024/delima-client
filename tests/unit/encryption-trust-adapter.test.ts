import { describe, expect, it, vi } from "vitest";
import {
  EncryptionTrustAdapterError,
  type EncryptionTrustAdapterContext,
  type SecureHistoryRecoveryContext,
  type SecureRecoverySetupContext,
} from "@/src/services/encryption-trust-service";
import { MatrixEncryptionTrustAdapter } from "@/src/matrix/encryption-trust-adapter";
import type {
  MatrixClientHandle,
  MatrixSdkClient,
  MatrixSdkCryptoApi,
  MatrixSdkSasCallbacks,
  MatrixSdkVerificationRequest,
  MatrixSdkVerifier,
  MatrixSecretStorageBroker,
} from "@/src/matrix/sdk-types";
import type { MatrixSession } from "@/src/matrix/types";

function cryptoApi(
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

function broker(
  overrides: Partial<MatrixSecretStorageBroker> = {},
): MatrixSecretStorageBroker {
  return {
    callbacks: {
      getSecretStorageKey: vi.fn(async () => null),
      cacheSecretStorageKey: vi.fn(),
    },
    withCredential: vi.fn(async (_kind, _secret, action) => action()),
    withRawKey: vi.fn(async (_key, action) => action()),
    clear: vi.fn(),
    ...overrides,
  };
}

function handle(
  crypto: MatrixSdkCryptoApi | undefined,
  secretStorage?: MatrixSecretStorageBroker,
): MatrixClientHandle {
  const client: MatrixSdkClient = {
    on: vi.fn(),
    off: vi.fn(),
    startClient: vi.fn(),
    stopClient: vi.fn(),
    getUserId: () => "@alice:example.test",
    getRooms: () => [],
    getRoom: () => null,
    getCrypto: () => crypto,
  };
  return {
    client,
    storageNamespace: "test",
    ...(secretStorage ? { secretStorage } : {}),
  };
}

const session: MatrixSession = {
  id: "session",
  serverUrl: "https://example.test",
  userId: "@alice:example.test",
  deviceId: "DEVICE",
  accessToken: "private-token",
  createdAt: 1,
  lastUsedAt: 1,
};

function inspectionContext(): EncryptionTrustAdapterContext & {
  readonly progress: string[];
} {
  const progress: string[] = [];
  return {
    signal: new AbortController().signal,
    progress,
    reportProgress: (value) => progress.push(value.step),
  };
}

function setupReadyCrypto(
  overrides: Partial<MatrixSdkCryptoApi> = {},
): MatrixSdkCryptoApi {
  return cryptoApi({
    getSecretStorageStatus: vi
      .fn()
      .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
      .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
      .mockResolvedValue({ ready: true, defaultKeyId: "secret-key" }),
    getKeyBackupInfo: vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ version: "1" }),
    getCrossSigningStatus: vi
      .fn()
      .mockResolvedValueOnce({
        publicKeysOnDevice: false,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValueOnce({
        publicKeysOnDevice: false,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValueOnce({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      })
      .mockResolvedValue({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      }),
    getActiveSessionBackupVersion: vi.fn(async () => "1"),
    getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
    isKeyBackupTrusted: vi.fn(async () => ({
      trusted: true,
      matchesDecryptionKey: true,
    })),
    ...overrides,
  });
}

describe("MatrixEncryptionTrustAdapter", () => {
  it("inspects device, secret storage, and backup trust from SDK state", async () => {
    const checkKeyBackupAndEnable = vi.fn(async () => ({
      trustInfo: { trusted: true, matchesDecryptionKey: true },
    }));
    const isKeyBackupTrusted = vi.fn(async () => ({
      trusted: true,
      matchesDecryptionKey: true,
    }));
    const crypto = cryptoApi({
      getDeviceVerificationStatus: vi.fn(async () => ({
        isVerified: () => true,
      })),
      getSecretStorageStatus: vi.fn(async () => ({
        ready: false,
        defaultKeyId: "secret-key",
      })),
      getActiveSessionBackupVersion: vi.fn(async () => null),
      getKeyBackupInfo: vi.fn(async () => ({ version: "7" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted,
      checkKeyBackupAndEnable,
    });
    const context = inspectionContext();
    const clientHandle = handle(crypto);
    Object.assign(clientHandle.client, {
      getAccountDataFromServer: vi.fn(async () => ({ algorithm: "m.secret_storage.v1.aes-hmac-sha2" })),
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      clientHandle,
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(adapter.inspect(context)).resolves.toEqual({
      cryptoAvailable: true,
      deviceTrust: "verified",
      secureRecovery: "locked",
      keyBackup: "ready",
      recoveryMethods: ["recovery-key"],
      backupEnabled: false,
    });
    expect(context.progress).toEqual(["checking"]);
    expect(crypto.getDeviceVerificationStatus).toHaveBeenCalledWith(
      "@alice:example.test",
      "DEVICE",
    );
    expect(isKeyBackupTrusted).toHaveBeenCalledTimes(1);
    expect(checkKeyBackupAndEnable).not.toHaveBeenCalled();
  });

  it("waits for recovery metadata before choosing a credential", async () => {
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: false, defaultKeyId: "pending" })),
    });
    const clientHandle = handle(crypto);
    const read = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        algorithm: "m.secret_storage.v1.aes-hmac-sha2",
        passphrase: { algorithm: "m.pbkdf2" },
      });
    Object.assign(clientHandle.client, { getAccountDataFromServer: read });
    const adapter = new MatrixEncryptionTrustAdapter(clientHandle, session, vi.fn(async () => "cancel" as const));
    const early = await adapter.inspect(inspectionContext());
    expect(early.recoveryMethods).toBeUndefined();
    await expect(adapter.inspect(inspectionContext())).resolves.toMatchObject({
      recoveryMethods: ["passphrase", "recovery-key"],
    });
    expect(read).toHaveBeenCalledWith("m.secret_storage.key.pending");
  });

  it("does not trust a backup without a matching key or a trusted signature", async () => {
    for (const key of [null, new Uint8Array(32)]) {
      const crypto = cryptoApi({
        getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
        getSessionBackupPrivateKey: vi.fn(async () => key?.slice() ?? null),
        isKeyBackupTrusted: vi.fn(async () => ({ trusted: false, matchesDecryptionKey: false })),
      });
      const adapter = new MatrixEncryptionTrustAdapter(handle(crypto), session, vi.fn());
      await expect(adapter.inspect(inspectionContext())).resolves.toMatchObject({ keyBackup: "untrusted" });
    }
  });

  it("keeps a trusted backup locked when this device has no matching local key", async () => {
    const checkKeyBackupAndEnable = vi.fn(async () => ({
      trustInfo: { trusted: true, matchesDecryptionKey: true },
    }));
    const isKeyBackupTrusted = vi.fn(async () => ({
      trusted: true,
      matchesDecryptionKey: false,
    }));
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({
        ready: true,
        defaultKeyId: "secret-key",
      })),
      getCrossSigningStatus: vi.fn(async () => ({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      })),
      getActiveSessionBackupVersion: vi.fn(async () => "7"),
      getKeyBackupInfo: vi.fn(async () => ({ version: "7" })),
      getSessionBackupPrivateKey: vi.fn(async () => null),
      isKeyBackupTrusted,
      checkKeyBackupAndEnable,
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(adapter.inspect(inspectionContext())).resolves.toMatchObject({
      cryptoAvailable: true,
      secureRecovery: "locked",
      keyBackup: "locked",
      backupEnabled: true,
    });
    expect(isKeyBackupTrusted).toHaveBeenCalledWith({ version: "7" });
    expect(checkKeyBackupAndEnable).not.toHaveBeenCalled();
  });

  it("does not claim secure recovery is ready until SSSS contains cross-signing", async () => {
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({
        ready: true,
        defaultKeyId: "secret-key",
      })),
      getCrossSigningStatus: vi.fn(async () => ({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      })),
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(adapter.inspect(inspectionContext())).resolves.toMatchObject({
      secureRecovery: "locked",
      keyBackup: "not-configured",
    });
  });

  it("runs SAS verification and confirms only after the user reports a match", async () => {
    const callbacks: MatrixSdkSasCallbacks = {
      sas: {
        emoji: [
          ["🐶", "Dog"],
          ["🌙", "Moon"],
          ["🎸", "Guitar"],
          ["🌲", "Tree"],
          ["🚲", "Bicycle"],
          ["🐙", "Octopus"],
          ["🎁", "Gift"],
        ],
        decimal: [1234, 4567, 7890],
      },
      confirm: vi.fn(async () => undefined),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(async () => undefined),
      cancel: vi.fn(),
      getShowSasCallbacks: () => callbacks,
      on: vi.fn(),
      off: vi.fn(),
    };
    const request: MatrixSdkVerificationRequest = {
      transactionId: "verify",
      otherUserId: session.userId,
      otherDeviceId: session.deviceId,
      phase: 3,
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const crypto = cryptoApi({
      requestOwnUserVerification: vi.fn(async () => request),
      getActiveSessionBackupVersion: vi.fn(async () => "1"),
    });
    const present = vi.fn(async () => "match" as const);
    const context = inspectionContext();
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto),
      session,
      present,
    );

    await adapter.verifyCurrentDevice(context);

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(present).toHaveBeenCalledWith({
      emoji: [
        { symbol: "🐶", name: "Dog" },
        { symbol: "🌙", name: "Moon" },
        { symbol: "🎸", name: "Guitar" },
        { symbol: "🌲", name: "Tree" },
        { symbol: "🚲", name: "Bicycle" },
        { symbol: "🐙", name: "Octopus" },
        { symbol: "🎁", name: "Gift" },
      ],
      decimal: [1234, 4567, 7890],
    });
    expect(callbacks.confirm).toHaveBeenCalledTimes(1);
    expect(callbacks.mismatch).not.toHaveBeenCalled();
    expect(callbacks.cancel).not.toHaveBeenCalled();
    expect(context.progress).toEqual([
      "requesting-device",
      "comparing-verification",
      "confirming-device",
    ]);
  });

  it("accepts a pending same-account verification request instead of creating another", async () => {
    const callbacks: MatrixSdkSasCallbacks = {
      sas: { decimal: [1234, 5678, 9012] },
      confirm: vi.fn(async () => undefined),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(async () => undefined),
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
      otherUserId: session.userId,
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
    const crypto = cryptoApi({ requestOwnUserVerification });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto),
      session,
      vi.fn(async () => "match" as const),
      () => request,
    );

    await adapter.verifyCurrentDevice(inspectionContext());

    expect(accept).toHaveBeenCalledTimes(1);
    expect(requestOwnUserVerification).not.toHaveBeenCalled();
    expect(callbacks.confirm).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "empty", sas: {} },
    {
      label: "malformed",
      sas: {
        emoji: [
          [" ", "Dog"],
          ["🌙", "Moon"],
          ["🎸", "Guitar"],
          ["🌲", "Tree"],
          ["🚲", "Bicycle"],
          ["🐙", "Octopus"],
          ["🎁", "Gift"],
        ] as const,
        decimal: [999, 5_000, 10_000] as const,
      },
    },
  ])("rejects $label SAS data without presenting it", async ({ sas }) => {
    const callbacks: MatrixSdkSasCallbacks = {
      sas,
      confirm: vi.fn(async () => undefined),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const cancelVerifier = vi.fn();
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(async () => undefined),
      cancel: cancelVerifier,
      getShowSasCallbacks: () => callbacks,
      on: vi.fn(),
      off: vi.fn(),
    };
    const request: MatrixSdkVerificationRequest = {
      otherUserId: session.userId,
      otherDeviceId: session.deviceId,
      phase: 3,
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const present = vi.fn(async () => "match" as const);
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(
        cryptoApi({
          requestOwnUserVerification: vi.fn(async () => request),
        }),
      ),
      session,
      present,
    );

    await expect(
      adapter.verifyCurrentDevice(inspectionContext()),
    ).rejects.toMatchObject({
      name: "EncryptionTrustAdapterError",
      code: "verification-cancelled",
      technicalCode: "M_CANCELLED",
    });
    expect(present).not.toHaveBeenCalled();
    expect(callbacks.confirm).not.toHaveBeenCalled();
    expect(callbacks.mismatch).not.toHaveBeenCalled();
    expect(callbacks.cancel).not.toHaveBeenCalled();
    expect(cancelVerifier).toHaveBeenCalledTimes(1);
  });

  it("detaches SAS listeners and consumes verifier rejection", async () => {
    const verifierFailure = new Error("remote-verifier-rejected");
    const on = vi.fn();
    const off = vi.fn();
    const cancel = vi.fn();
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(() => Promise.reject(verifierFailure)),
      cancel,
      getShowSasCallbacks: () => null,
      on,
      off,
    };
    const request: MatrixSdkVerificationRequest = {
      otherUserId: session.userId,
      otherDeviceId: session.deviceId,
      phase: 3,
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const present = vi.fn(async () => "match" as const);
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(
        cryptoApi({
          requestOwnUserVerification: vi.fn(async () => request),
        }),
      ),
      session,
      present,
    );

    await expect(
      adapter.verifyCurrentDevice(inspectionContext()),
    ).rejects.toBe(verifierFailure);
    expect(present).not.toHaveBeenCalled();
    expect(on).toHaveBeenCalledWith("show_sas", expect.any(Function));
    expect(off).toHaveBeenCalledWith("show_sas", on.mock.calls[0]?.[1]);
    expect(cancel).toHaveBeenCalledWith(verifierFailure);
  });

  it("cancels a verification request that times out while waiting for the other device", async () => {
    vi.useFakeTimers();
    try {
      const cancelRequest = vi.fn(async () => undefined);
      const verifier: MatrixSdkVerifier = {
        hasBeenCancelled: false,
        verify: vi.fn(() => new Promise<void>(() => undefined)),
        cancel: vi.fn(),
        getShowSasCallbacks: () => null,
        on: vi.fn(),
        off: vi.fn(),
      };
      const request: MatrixSdkVerificationRequest = {
        otherUserId: session.userId,
        phase: 1,
        pending: true,
        timeout: 25,
        methods: ["m.sas.v1"],
        verifier,
        accept: vi.fn(async () => undefined),
        cancel: cancelRequest,
        startVerification: vi.fn(async () => verifier),
        on: vi.fn(),
        off: vi.fn(),
      };
      const adapter = new MatrixEncryptionTrustAdapter(
        handle(
          cryptoApi({
            requestOwnUserVerification: vi.fn(async () => request),
          }),
        ),
        session,
        vi.fn(async () => "cancel" as const),
      );

      const operation = adapter.verifyCurrentDevice(inspectionContext());
      const rejected = expect(operation).rejects.toMatchObject({
        name: "TimeoutError",
      });
      await vi.advanceTimersByTimeAsync(25);
      await rejected;
      expect(cancelRequest).toHaveBeenCalledTimes(1);
      expect(request.off).toHaveBeenCalledWith("change", expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the whole request when SAS never becomes available", async () => {
    vi.useFakeTimers();
    try {
      const cancelRequest = vi.fn(async () => undefined);
      const cancelVerifier = vi.fn();
      const verifier: MatrixSdkVerifier = {
        hasBeenCancelled: false,
        verify: vi.fn(() => new Promise<void>(() => undefined)),
        cancel: cancelVerifier,
        getShowSasCallbacks: () => null,
        on: vi.fn(),
        off: vi.fn(),
      };
      const request: MatrixSdkVerificationRequest = {
        otherUserId: session.userId,
        phase: 3,
        pending: true,
        timeout: 50,
        methods: ["m.sas.v1"],
        verifier,
        accept: vi.fn(async () => undefined),
        cancel: cancelRequest,
        startVerification: vi.fn(async () => verifier),
        on: vi.fn(),
        off: vi.fn(),
      };
      const adapter = new MatrixEncryptionTrustAdapter(
        handle(
          cryptoApi({
            requestOwnUserVerification: vi.fn(async () => request),
          }),
        ),
        session,
        vi.fn(async () => "cancel" as const),
      );

      const operation = adapter.verifyCurrentDevice(inspectionContext());
      const rejected = expect(operation).rejects.toMatchObject({
        name: "TimeoutError",
      });
      await vi.advanceTimersByTimeAsync(1_000);
      await rejected;
      expect(cancelRequest).toHaveBeenCalledTimes(1);
      expect(cancelVerifier).toHaveBeenCalledWith(
        expect.objectContaining({ name: "TimeoutError" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops presenting SAS immediately when the remote verifier fails", async () => {
    const remoteFailure = new Error("remote-verifier-failed");
    let rejectVerification!: (error: Error) => void;
    const verification = new Promise<void>((_resolve, reject) => {
      rejectVerification = reject;
    });
    const callbacks: MatrixSdkSasCallbacks = {
      sas: { decimal: [1234, 5678, 9012] },
      confirm: vi.fn(async () => undefined),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const cancelVerifier = vi.fn();
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(() => verification),
      cancel: cancelVerifier,
      getShowSasCallbacks: () => callbacks,
      on: vi.fn(),
      off: vi.fn(),
    };
    const request: MatrixSdkVerificationRequest = {
      otherUserId: session.userId,
      phase: 3,
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const present = vi.fn(() => new Promise<"match">(() => undefined));
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(
        cryptoApi({
          requestOwnUserVerification: vi.fn(async () => request),
        }),
      ),
      session,
      present,
    );

    const operation = adapter.verifyCurrentDevice(inspectionContext());
    await vi.waitFor(() => expect(present).toHaveBeenCalledTimes(1));
    rejectVerification(remoteFailure);

    await expect(operation).rejects.toBe(remoteFailure);
    expect(cancelVerifier).toHaveBeenCalledWith(remoteFailure);
    expect(callbacks.confirm).not.toHaveBeenCalled();
  });

  it("does not hang on abort while the SAS dialog is open", async () => {
    const callbacks: MatrixSdkSasCallbacks = {
      sas: { decimal: [1234, 5678, 9012] },
      confirm: vi.fn(async () => undefined),
      mismatch: vi.fn(),
      cancel: vi.fn(),
    };
    const cancelVerifier = vi.fn();
    const verifier: MatrixSdkVerifier = {
      hasBeenCancelled: false,
      verify: vi.fn(() => new Promise<void>(() => undefined)),
      cancel: cancelVerifier,
      getShowSasCallbacks: () => callbacks,
      on: vi.fn(),
      off: vi.fn(),
    };
    const request: MatrixSdkVerificationRequest = {
      otherUserId: session.userId,
      phase: 3,
      pending: true,
      timeout: 60_000,
      methods: ["m.sas.v1"],
      verifier,
      accept: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      startVerification: vi.fn(async () => verifier),
      on: vi.fn(),
      off: vi.fn(),
    };
    const present = vi.fn(() => new Promise<"match">(() => undefined));
    const controller = new AbortController();
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(
        cryptoApi({
          requestOwnUserVerification: vi.fn(async () => request),
        }),
      ),
      session,
      present,
    );
    const context = {
      signal: controller.signal,
      reportProgress: vi.fn(),
    };

    const operation = adapter.verifyCurrentDevice(context);
    await vi.waitFor(() => expect(present).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelVerifier).toHaveBeenCalledWith(
      expect.objectContaining({ name: "AbortError" }),
    );
  });

  it.each([
    {
      label: "secret storage",
      storage: { ready: false, defaultKeyId: "existing-secret-key" },
      backup: null,
    },
    {
      label: "key backup",
      storage: { ready: false, defaultKeyId: null },
      backup: { version: "existing-backup" },
    },
  ])(
    "refuses setup when existing $label would be replaced",
    async ({ storage, backup }) => {
      const createRecoveryKeyFromPassphrase = vi.fn(async () => ({
        privateKey: new Uint8Array(32),
        encodedPrivateKey: "must-not-be-generated",
      }));
      const bootstrapSecretStorage = vi.fn(async () => undefined);
      const bootstrapCrossSigning = vi.fn(async () => undefined);
      const crypto = cryptoApi({
        getSecretStorageStatus: vi.fn(async () => storage),
        getKeyBackupInfo: vi.fn(async () => backup),
        createRecoveryKeyFromPassphrase,
        bootstrapSecretStorage,
        bootstrapCrossSigning,
      });
      const presentGeneratedRecoveryKey = vi.fn(
        async () => "confirmed-saved" as const,
      );
      const requestAccountPassword = vi.fn(async () => "not-requested");
      const adapter = new MatrixEncryptionTrustAdapter(
        handle(crypto, broker()),
        session,
        vi.fn(async () => "cancel" as const),
      );

      await expect(
        adapter.setupSecureRecovery({
          signal: new AbortController().signal,
          reportProgress: vi.fn(),
          presentGeneratedRecoveryKey,
          requestAccountPassword,
        }),
      ).rejects.toMatchObject({
        name: "EncryptionTrustAdapterError",
        code: "recovery-already-configured",
      });
      expect(createRecoveryKeyFromPassphrase).not.toHaveBeenCalled();
      expect(presentGeneratedRecoveryKey).not.toHaveBeenCalled();
      expect(bootstrapSecretStorage).not.toHaveBeenCalled();
      expect(bootstrapCrossSigning).not.toHaveBeenCalled();
      expect(crypto.checkKeyBackupAndEnable).not.toHaveBeenCalled();
      expect(requestAccountPassword).not.toHaveBeenCalled();
    },
  );

  it("preserves a complete existing cross-signing identity while adding recovery", async () => {
    const existingIdentity = {
      publicKeysOnDevice: true,
      privateKeysInSecretStorage: false,
      privateKeysCachedLocally: {
        masterKey: true,
        selfSigningKey: true,
        userSigningKey: true,
      },
    } as const;
    const storedIdentity = {
      ...existingIdentity,
      privateKeysInSecretStorage: true,
    } as const;
    const order: string[] = [];
    const privateKey = new Uint8Array(32).fill(7);
    const bootstrapCrossSigning = vi.fn(async () => {
      order.push("rotate-identity");
    });
    const bootstrapSecretStorage = vi.fn(async (options) => {
      order.push("create-secret-storage");
      await options.createSecretStorageKey?.();
    });
    const crypto = cryptoApi({
      getSecretStorageStatus: vi
        .fn()
        .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
        .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
        .mockResolvedValue({ ready: true, defaultKeyId: "secret-key" }),
      getKeyBackupInfo: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ version: "11" }),
      getCrossSigningStatus: vi
        .fn()
        .mockResolvedValueOnce(existingIdentity)
        .mockResolvedValueOnce(existingIdentity)
        .mockResolvedValue(storedIdentity),
      createRecoveryKeyFromPassphrase: vi.fn(async () => {
        order.push("generate-key");
        return { privateKey, encodedPrivateKey: "SAFE KEY" };
      }),
      bootstrapCrossSigning,
      bootstrapSecretStorage,
      checkKeyBackupAndEnable: vi.fn(async () => {
        order.push("enable-backup");
        return null;
      }),
      getActiveSessionBackupVersion: vi.fn(async () => "11"),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({
        trusted: true,
        matchesDecryptionKey: true,
      })),
    });
    const presentGeneratedRecoveryKey = vi.fn(async () => {
      expect(order).toEqual(["generate-key"]);
      order.push("confirm-key-saved");
      return "confirmed-saved" as const;
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, broker()),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(
      adapter.setupSecureRecovery({
        signal: new AbortController().signal,
        reportProgress: vi.fn(),
        presentGeneratedRecoveryKey,
      }),
    ).resolves.toMatchObject({
      secureRecovery: "ready",
      keyBackup: "ready",
    });

    expect(bootstrapCrossSigning).not.toHaveBeenCalled();
    expect(order).toEqual([
      "generate-key",
      "confirm-key-saved",
      "create-secret-storage",
      "enable-backup",
    ]);
    expect(privateKey).toEqual(new Uint8Array(32));
  });

  it("refuses setup when an existing cross-signing identity is not completely cached", async () => {
    const createRecoveryKeyFromPassphrase = vi.fn(async () => ({
      privateKey: new Uint8Array(32),
      encodedPrivateKey: "must-not-be-created",
    }));
    const bootstrapCrossSigning = vi.fn(async () => undefined);
    const crypto = cryptoApi({
      getCrossSigningStatus: vi.fn(async () => ({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })),
      createRecoveryKeyFromPassphrase,
      bootstrapCrossSigning,
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, broker()),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(
      adapter.setupSecureRecovery({
        signal: new AbortController().signal,
        reportProgress: vi.fn(),
        presentGeneratedRecoveryKey: vi.fn(),
      }),
    ).rejects.toMatchObject({
      code: "recovery-already-configured",
    });
    expect(createRecoveryKeyFromPassphrase).not.toHaveBeenCalled();
    expect(bootstrapCrossSigning).not.toHaveBeenCalled();
  });

  it("rechecks account state after key confirmation and never overwrites concurrent setup", async () => {
    const privateKey = new Uint8Array(32).fill(3);
    const bootstrapCrossSigning = vi.fn(async () => undefined);
    const bootstrapSecretStorage = vi.fn(async () => undefined);
    const crypto = cryptoApi({
      getSecretStorageStatus: vi
        .fn()
        .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
        .mockResolvedValueOnce({ ready: true, defaultKeyId: "other-device-key" }),
      getKeyBackupInfo: vi.fn(async () => null),
      createRecoveryKeyFromPassphrase: vi.fn(async () => ({
        privateKey,
        encodedPrivateKey: "locally-generated-key",
      })),
      bootstrapCrossSigning,
      bootstrapSecretStorage,
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, broker()),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(
      adapter.setupSecureRecovery({
        signal: new AbortController().signal,
        reportProgress: vi.fn(),
        presentGeneratedRecoveryKey: vi.fn(
          async () => "confirmed-saved" as const,
        ),
      }),
    ).rejects.toMatchObject({ code: "recovery-already-configured" });
    expect(bootstrapCrossSigning).not.toHaveBeenCalled();
    expect(bootstrapSecretStorage).not.toHaveBeenCalled();
    expect(privateKey).toEqual(new Uint8Array(32));
  });

  it("requests a UIA password only after the homeserver challenges the upload", async () => {
    const order: string[] = [];
    const requestAccountPassword = vi.fn(async () => {
      order.push("password-requested");
      return "one-use-password";
    });
    const makeRequest = vi.fn(
      async (auth: Record<string, unknown> | null): Promise<void> => {
        if (auth === null) {
          order.push("initial-request");
          expect(requestAccountPassword).not.toHaveBeenCalled();
          throw {
            data: {
              session: "uia-session",
              completed: [],
              flows: [{ stages: ["m.login.password"] }],
            },
          };
        }
        order.push("authenticated-request");
      },
    );
    const bootstrapCrossSigning = vi.fn(async (options) => {
      await options.authUploadDeviceSigningKeys?.(makeRequest);
    });
    const crypto = setupReadyCrypto({ bootstrapCrossSigning });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, broker()),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await adapter.setupSecureRecovery({
      signal: new AbortController().signal,
      reportProgress: vi.fn(),
      presentGeneratedRecoveryKey: vi.fn(
        async () => "confirmed-saved" as const,
      ),
      requestAccountPassword,
    });

    expect(order).toEqual([
      "initial-request",
      "password-requested",
      "authenticated-request",
    ]);
    expect(makeRequest).toHaveBeenNthCalledWith(1, null);
    expect(makeRequest).toHaveBeenNthCalledWith(2, {
      type: "m.login.password",
      identifier: { type: "m.id.user", user: session.userId },
      password: "one-use-password",
      session: "uia-session",
    });
    expect(requestAccountPassword).toHaveBeenCalledTimes(1);
  });

  it("completes dummy UIA without asking for an account password", async () => {
    const requestAccountPassword = vi.fn(async () => "must-not-be-requested");
    const makeRequest = vi.fn(
      async (auth: Record<string, unknown> | null): Promise<void> => {
        if (auth === null) {
          throw {
            session: "dummy-session",
            completed: [],
            flows: [{ stages: ["m.login.dummy"] }],
          };
        }
      },
    );
    const bootstrapCrossSigning = vi.fn(async (options) => {
      await options.authUploadDeviceSigningKeys?.(makeRequest);
    });
    const crypto = setupReadyCrypto({ bootstrapCrossSigning });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, broker()),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await adapter.setupSecureRecovery({
      signal: new AbortController().signal,
      reportProgress: vi.fn(),
      presentGeneratedRecoveryKey: vi.fn(
        async () => "confirmed-saved" as const,
      ),
      requestAccountPassword,
    });

    expect(makeRequest).toHaveBeenNthCalledWith(1, null);
    expect(makeRequest).toHaveBeenNthCalledWith(2, {
      type: "m.login.dummy",
      session: "dummy-session",
    });
    expect(requestAccountPassword).not.toHaveBeenCalled();
  });

  it("sets up recovery only after confirmation and zeroes generated key bytes", async () => {
    const privateKey = new Uint8Array(32).fill(9);
    const generated = {
      privateKey,
      encodedPrivateKey: "ABCD EFGH IJKL",
      keyInfo: { name: "Delima recovery" },
    };
    const bootstrapSecretStorage = vi.fn(async (options) => {
      await options.createSecretStorageKey?.();
    });
    const getSecretStorageStatus = vi
      .fn()
      .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
      .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
      .mockResolvedValue({ ready: true, defaultKeyId: "secret-key" });
    const getKeyBackupInfo = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ version: "8" });
    const getCrossSigningStatus = vi
      .fn()
      .mockResolvedValueOnce({
        publicKeysOnDevice: false,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValueOnce({
        publicKeysOnDevice: false,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValueOnce({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      })
      .mockResolvedValue({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      });
    const crypto = cryptoApi({
      createRecoveryKeyFromPassphrase: vi.fn(async () => generated),
      bootstrapSecretStorage,
      getSecretStorageStatus,
      getKeyBackupInfo,
      getCrossSigningStatus,
      getActiveSessionBackupVersion: vi.fn(async () => "8"),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({
        trusted: true,
        matchesDecryptionKey: true,
      })),
    });
    const secretStorage = broker();
    const progress: string[] = [];
    const presentGeneratedRecoveryKey = vi.fn(
      async () => "confirmed-saved" as const,
    );
    const context: SecureRecoverySetupContext = {
      signal: new AbortController().signal,
      reportProgress: (value) => progress.push(value.step),
      presentGeneratedRecoveryKey,
      decryptionPassword: "new recovery passphrase",
    };
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, secretStorage),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(adapter.setupSecureRecovery(context)).resolves.toMatchObject({
      secureRecovery: "ready",
      keyBackup: "ready",
    });

    expect(crypto.createRecoveryKeyFromPassphrase).toHaveBeenCalledWith("new recovery passphrase");
    expect(presentGeneratedRecoveryKey).toHaveBeenCalledWith("ABCD EFGH IJKL");
    expect(secretStorage.withRawKey).toHaveBeenCalledWith(
      privateKey,
      expect.any(Function),
    );
    expect(bootstrapSecretStorage).toHaveBeenCalledWith({
      createSecretStorageKey: expect.any(Function),
      setupNewKeyBackup: true,
      setupNewSecretStorage: true,
    });
    expect(crypto.bootstrapCrossSigning).toHaveBeenCalledWith({
      authUploadDeviceSigningKeys: expect.any(Function),
    });
    expect(crypto.checkKeyBackupAndEnable).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([
      "creating-recovery",
      "saving-cross-signing",
      "enabling-backup",
    ]);
    expect(privateKey).toEqual(new Uint8Array(32));
  });

  it("zeroes generated key material when recovery setup is cancelled", async () => {
    const privateKey = new Uint8Array(32).fill(4);
    const crypto = cryptoApi({
      createRecoveryKeyFromPassphrase: vi.fn(async () => ({
        privateKey,
        encodedPrivateKey: "cancelled-key",
      })),
      getCrossSigningStatus: vi.fn(async () => ({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: false,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      })),
    });
    const secretStorage = broker();
    const context: SecureRecoverySetupContext = {
      signal: new AbortController().signal,
      reportProgress: vi.fn(),
      presentGeneratedRecoveryKey: vi.fn(async () => "cancelled" as const),
    };
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, secretStorage),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(adapter.setupSecureRecovery(context)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(secretStorage.withRawKey).not.toHaveBeenCalled();
    expect(privateKey).toEqual(new Uint8Array(32));
  });

  it("releases the credential before enabling on-demand history recovery", async () => {
    const order: string[] = [];
    const restoreKeyBackup = vi.fn(async () => ({ total: 12, imported: 10 }));
    const getCrossSigningStatus = vi
      .fn()
      .mockResolvedValueOnce({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValueOnce({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: false,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })
      .mockResolvedValue({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: true,
          userSigningKey: true,
        },
      });
    const crypto = cryptoApi({
      loadSessionBackupPrivateKeyFromSecretStorage: vi.fn(async () => {
        order.push("load-backup-key");
      }),
      bootstrapCrossSigning: vi.fn(async () => {
        order.push("restore-cross-signing");
      }),
      restoreKeyBackup,
      checkKeyBackupAndEnable: vi.fn(async () => {
        order.push("enable-backup");
        return {
          trustInfo: { trusted: true, matchesDecryptionKey: true },
        };
      }),
      getCrossSigningStatus,
      getSecretStorageStatus: vi.fn(async () => ({
        ready: true,
        defaultKeyId: "secret-key",
      })),
      getActiveSessionBackupVersion: vi.fn(async () => "9"),
      getKeyBackupInfo: vi.fn(async () => ({ version: "9" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({
        trusted: true,
        matchesDecryptionKey: true,
      })),
    });
    const secretStorage = broker({
      withCredential: vi.fn(async (kind, secret, action, preferredKeyId) => {
        expect(kind).toBe("passphrase");
        expect(secret).toBe("credential-not-retained");
        expect(preferredKeyId).toBe("secret-key");
        order.push("credential-open");
        const result = await action();
        order.push("credential-closed");
        return result;
      }),
    });
    const progress: Array<{ step: string; completed?: number; total?: number }> = [];
    const context: SecureHistoryRecoveryContext = {
      signal: new AbortController().signal,
      reportProgress: (value) => progress.push(value),
      withRecoveryCredential: async (consumer) =>
        consumer("passphrase", "credential-not-retained"),
    };
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, secretStorage),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await adapter.recoverSecureHistory(context);

    expect(order).toEqual([
      "credential-open",
      "restore-cross-signing",
      "load-backup-key",
      "credential-closed",
      "enable-backup",
    ]);
    expect(restoreKeyBackup).not.toHaveBeenCalled();
    expect(progress).toEqual([
      { step: "unlocking-storage" },
      { step: "restoring-identity" },
      { step: "enabling-backup" },
      { step: "finishing" },
    ]);
  });

  it("uses the default key lookup and overlaps backup lookup with identity revalidation", async () => {
    const identity = {
      publicKeysOnDevice: true, privateKeysInSecretStorage: true,
      privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
    };
    let finishIdentity!: () => void;
    const identityPending = new Promise<typeof identity>((resolve) => {
      finishIdentity = () => resolve(identity);
    });
    const getCrossSigningStatus = vi.fn().mockResolvedValueOnce(identity)
      .mockReturnValueOnce(identityPending).mockResolvedValue(identity);
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: true, defaultKeyId: "key" })),
      getCrossSigningStatus,
      getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({ trusted: true, matchesDecryptionKey: true })),
    });
    const clientHandle = handle(crypto, broker());
    const getDefaultKeyId = vi.fn(async () => "key");
    Object.assign(clientHandle.client, { secretStorage: { getDefaultKeyId } });
    const adapter = new MatrixEncryptionTrustAdapter(clientHandle, session, vi.fn());
    const result = adapter.recoverSecureHistory({
      signal: new AbortController().signal, reportProgress: vi.fn(),
      withRecoveryCredential: (consumer) => consumer("passphrase", "correct password"),
    });
    try {
      await vi.waitFor(() => expect(crypto.getKeyBackupInfo).toHaveBeenCalledOnce());
      expect(crypto.getSecretStorageStatus).not.toHaveBeenCalled();
    } finally {
      finishIdentity();
    }
    await expect(result).resolves.toMatchObject({ keyBackup: "ready" });
    expect(getDefaultKeyId).toHaveBeenCalledOnce();
    expect(crypto.getSecretStorageStatus).toHaveBeenCalledOnce();
  });

  it("refreshes the public identity while initial account data is still loading", async () => {
    const ready = {
      publicKeysOnDevice: true, privateKeysInSecretStorage: true,
      privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
    };
    let finishInitial!: () => void;
    const initial = new Promise<typeof ready>((resolve) => {
      finishInitial = () => resolve({ ...ready, publicKeysOnDevice: false,
        privateKeysCachedLocally: { masterKey: false, selfSigningKey: false, userSigningKey: false } });
    });
    const refresh = vi.fn(async () => true);
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: true, defaultKeyId: "key" })),
      getCrossSigningStatus: vi.fn().mockReturnValueOnce(initial).mockResolvedValue(ready),
      userHasCrossSigningKeys: refresh,
      getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({ trusted: true, matchesDecryptionKey: true })),
    });
    const clientHandle = handle(crypto, broker());
    Object.assign(clientHandle.client, { isInitialSyncComplete: () => false });
    const adapter = new MatrixEncryptionTrustAdapter(clientHandle, session, vi.fn());
    const result = adapter.recoverSecureHistory({
      signal: new AbortController().signal, reportProgress: vi.fn(),
      withRecoveryCredential: (consumer) => consumer("passphrase", "correct password"),
    });
    try {
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(crypto.loadSessionBackupPrivateKeyFromSecretStorage).not.toHaveBeenCalled();
    } finally { finishInitial(); }
    await expect(result).resolves.toMatchObject({ keyBackup: "ready" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("does not fail a ready recovery if the speculative refresh fails", async () => {
    const ready = {
      publicKeysOnDevice: true, privateKeysInSecretStorage: true,
      privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
    };
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: true, defaultKeyId: "key" })),
      getCrossSigningStatus: vi.fn(async () => ready),
      userHasCrossSigningKeys: vi.fn(async () => { throw new Error("network failure"); }),
      getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({ trusted: true, matchesDecryptionKey: true })),
    });
    const clientHandle = handle(crypto, broker());
    Object.assign(clientHandle.client, { isInitialSyncComplete: () => false });
    const adapter = new MatrixEncryptionTrustAdapter(clientHandle, session, vi.fn());
    await expect(adapter.recoverSecureHistory({
      signal: new AbortController().signal, reportProgress: vi.fn(),
      withRecoveryCredential: (consumer) => consumer("passphrase", "correct password"),
    })).resolves.toMatchObject({ keyBackup: "ready" });
  });

  it("refreshes a missing first-login identity and completes recovery on the first submission", async () => {
    let loaded = false;
    const identity = () => ({
      publicKeysOnDevice: loaded,
      privateKeysInSecretStorage: true,
      privateKeysCachedLocally: { masterKey: loaded, selfSigningKey: loaded, userSigningKey: loaded },
    });
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: true, defaultKeyId: "key" })),
      getCrossSigningStatus: vi.fn(async () => identity()),
      userHasCrossSigningKeys: vi.fn(async () => { loaded = true; return true; }),
      getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({ trusted: true, matchesDecryptionKey: true })),
    });
    const adapter = new MatrixEncryptionTrustAdapter(handle(crypto, broker()), session, vi.fn());
    const credential = vi.fn((consumer) => consumer("passphrase", "correct password"));
    await expect(adapter.recoverSecureHistory({
      signal: new AbortController().signal, reportProgress: vi.fn(), withRecoveryCredential: credential,
    })).resolves.toMatchObject({ keyBackup: "ready" });
    expect(crypto.userHasCrossSigningKeys).toHaveBeenCalledWith(session.userId, true);
    expect(credential).toHaveBeenCalledOnce();
  });

  it("waits for delayed account data before consuming the recovery password", async () => {
    vi.useFakeTimers();
    try {
      const identity = {
        publicKeysOnDevice: true, privateKeysInSecretStorage: true,
        privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
      };
      const storage = vi.fn().mockResolvedValueOnce({ ready: false, defaultKeyId: null })
        .mockResolvedValueOnce({ ready: false, defaultKeyId: null })
        .mockResolvedValue({ ready: true, defaultKeyId: "key" });
      const crypto = cryptoApi({
        getSecretStorageStatus: storage, getCrossSigningStatus: vi.fn(async () => identity),
        getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
        getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
        isKeyBackupTrusted: vi.fn(async () => ({ trusted: true, matchesDecryptionKey: true })),
      });
      const adapter = new MatrixEncryptionTrustAdapter(handle(crypto, broker()), session, vi.fn());
      const credential = vi.fn((consumer) => consumer("passphrase", "correct password"));
      const result = adapter.recoverSecureHistory({
        signal: new AbortController().signal, reportProgress: vi.fn(), withRecoveryCredential: credential,
      });
      await vi.advanceTimersByTimeAsync(250);
      await expect(result).resolves.toMatchObject({ keyBackup: "ready" });
      expect(credential).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("stops waiting for recovery state when interrupted", async () => {
    vi.useFakeTimers();
    try {
      const crypto = cryptoApi({
        getSecretStorageStatus: vi.fn(async () => ({ ready: false, defaultKeyId: "key" })),
      });
      const credential = vi.fn();
      const controller = new AbortController();
      const adapter = new MatrixEncryptionTrustAdapter(handle(crypto, broker()), session, vi.fn());
      const result = adapter.recoverSecureHistory({
        signal: controller.signal, reportProgress: vi.fn(), withRecoveryCredential: credential,
      });
      const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await rejected;
      expect(credential).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("finishes first-login recovery when the restored backup key matches before signatures are trusted", async () => {
    let restored = false;
    const identity = {
      publicKeysOnDevice: true,
      privateKeysInSecretStorage: true,
      privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
    };
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({ ready: true, defaultKeyId: "key" })),
      getCrossSigningStatus: vi.fn(async () => identity),
      getKeyBackupInfo: vi.fn(async () => ({ version: "1" })),
      loadSessionBackupPrivateKeyFromSecretStorage: vi.fn(async () => { restored = true; }),
      getSessionBackupPrivateKey: vi.fn(async () => restored ? new Uint8Array(32) : null),
      isKeyBackupTrusted: vi.fn(async () => ({ trusted: false, matchesDecryptionKey: restored })),
    });
    const adapter = new MatrixEncryptionTrustAdapter(handle(crypto, broker()), session, vi.fn());
    await expect(adapter.recoverSecureHistory({
      signal: new AbortController().signal,
      reportProgress: vi.fn(),
      withRecoveryCredential: (consumer) => consumer("passphrase", "correct password"),
    })).resolves.toMatchObject({ secureRecovery: "ready", keyBackup: "ready" });
    expect(crypto.loadSessionBackupPrivateKeyFromSecretStorage).toHaveBeenCalledOnce();
  });

  it("creates a first backup inside an unlocked existing SSSS without replacing it", async () => {
    const identity = {
      publicKeysOnDevice: true,
      privateKeysInSecretStorage: true,
      privateKeysCachedLocally: {
        masterKey: true,
        selfSigningKey: true,
        userSigningKey: true,
      },
    } as const;
    let credentialOpen = false;
    const bootstrapSecretStorage = vi.fn(async () => {
      expect(credentialOpen).toBe(true);
    });
    const loadSessionBackupPrivateKeyFromSecretStorage = vi.fn();
    const checkKeyBackupAndEnable = vi.fn(async () => {
      expect(credentialOpen).toBe(false);
      return null;
    });
    const getKeyBackupInfo = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ version: "new-backup" });
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({
        ready: true,
        defaultKeyId: "existing-secret-key",
      })),
      getCrossSigningStatus: vi.fn(async () => identity),
      getKeyBackupInfo,
      bootstrapSecretStorage,
      loadSessionBackupPrivateKeyFromSecretStorage,
      checkKeyBackupAndEnable,
      getActiveSessionBackupVersion: vi.fn(async () => "new-backup"),
      getSessionBackupPrivateKey: vi.fn(async () => new Uint8Array(32)),
      isKeyBackupTrusted: vi.fn(async () => ({
        trusted: true,
        matchesDecryptionKey: true,
      })),
    });
    const secretStorage = broker({
      withCredential: vi.fn(async (_kind, _secret, action) => {
        credentialOpen = true;
        try {
          return await action();
        } finally {
          credentialOpen = false;
        }
      }),
    });
    const progress: string[] = [];
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, secretStorage),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(
      adapter.recoverSecureHistory({
        signal: new AbortController().signal,
        reportProgress: (value) => progress.push(value.step),
        withRecoveryCredential: (consumer) =>
          consumer("recovery-key", "one-use-secret"),
      }),
    ).resolves.toMatchObject({
      secureRecovery: "ready",
      keyBackup: "ready",
    });

    expect(bootstrapSecretStorage).toHaveBeenCalledWith({
      setupNewKeyBackup: true,
      setupNewSecretStorage: false,
    });
    expect(loadSessionBackupPrivateKeyFromSecretStorage).not.toHaveBeenCalled();
    expect(checkKeyBackupAndEnable).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([
      "unlocking-storage",
      "enabling-backup",
      "finishing",
    ]);
  });

  it("refuses recovery from an unsafe partial cross-signing identity", async () => {
    const secretStorage = broker();
    const bootstrapCrossSigning = vi.fn(async () => undefined);
    const bootstrapSecretStorage = vi.fn(async () => undefined);
    const crypto = cryptoApi({
      getSecretStorageStatus: vi.fn(async () => ({
        ready: false,
        defaultKeyId: "secret-key",
      })),
      getCrossSigningStatus: vi.fn(async () => ({
        publicKeysOnDevice: true,
        privateKeysInSecretStorage: true,
        privateKeysCachedLocally: {
          masterKey: true,
          selfSigningKey: false,
          userSigningKey: false,
        },
      })),
      bootstrapCrossSigning,
      bootstrapSecretStorage,
    });
    const adapter = new MatrixEncryptionTrustAdapter(
      handle(crypto, secretStorage),
      session,
      vi.fn(async () => "cancel" as const),
    );

    await expect(
      adapter.recoverSecureHistory({
        signal: new AbortController().signal,
        reportProgress: vi.fn(),
        withRecoveryCredential: vi.fn(),
      }),
    ).rejects.toMatchObject({
      code: "recovery-not-configured",
      technicalCode: "M_NOT_FOUND",
    });
    expect(secretStorage.withCredential).not.toHaveBeenCalled();
    expect(bootstrapCrossSigning).not.toHaveBeenCalled();
    expect(bootstrapSecretStorage).not.toHaveBeenCalled();
  });

  it("reports a finite safe error when crypto or secret storage is unavailable", async () => {
    const context = inspectionContext();
    const noCrypto = new MatrixEncryptionTrustAdapter(
      handle(undefined),
      session,
      vi.fn(async () => "cancel" as const),
    );
    await expect(noCrypto.inspect(context)).rejects.toEqual(
      new EncryptionTrustAdapterError("crypto-unavailable"),
    );

    const noSecretStorage = new MatrixEncryptionTrustAdapter(
      handle(cryptoApi()),
      session,
      vi.fn(async () => "cancel" as const),
    );
    await expect(
      noSecretStorage.recoverSecureHistory({
        signal: new AbortController().signal,
        reportProgress: vi.fn(),
        withRecoveryCredential: vi.fn(),
      }),
    ).rejects.toMatchObject({
      name: "EncryptionTrustAdapterError",
      code: "crypto-unavailable",
    });
  });
});
