import { diagnostics } from "../services/diagnostics";
import type {
  EncryptionTrustAssessment,
  RecoveryMethod,
} from "../domain/encryption-trust";
import {
  EncryptionTrustAdapterError,
  type EncryptionTrustAdapter,
  type EncryptionTrustAdapterContext,
  type SecureHistoryRecoveryContext,
  type SecureRecoverySetupContext,
} from "../services/encryption-trust-service";
import type {
  MatrixClientHandle,
  MatrixSdkCryptoApi,
  MatrixSdkSasCallbacks,
  MatrixSdkVerificationRequest,
  MatrixSdkVerifier,
} from "./sdk-types";
import type { MatrixSession } from "./types";

export interface VerificationSasPresentation {
  readonly emoji?: readonly {
    readonly symbol: string;
    readonly name: string;
  }[];
  readonly decimal?: readonly [number, number, number];
}

export type VerificationSasDecision = "match" | "mismatch" | "cancel";

export type PresentVerificationSas = (
  sas: VerificationSasPresentation,
) => Promise<VerificationSasDecision>;

function abortError(): Error {
  const error = new Error("operation-aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

function waitForRecoveryState(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function getRecoveryKeyId(handle: MatrixClientHandle, crypto: MatrixSdkCryptoApi): Promise<string | null> {
  // The SDK's full status check also inspects every stored secret. Recovery
  // only needs the default ID here; cross-signing is checked independently.
  if (handle.client.secretStorage) return handle.client.secretStorage.getDefaultKeyId();
  return (await crypto.getSecretStorageStatus()).defaultKeyId;
}

function cryptoFor(handle: MatrixClientHandle): MatrixSdkCryptoApi {
  const crypto = handle.client.getCrypto?.();
  if (!crypto) {
    throw new EncryptionTrustAdapterError("crypto-unavailable");
  }
  return crypto;
}

async function inspectAssessment(
  handle: MatrixClientHandle,
  crypto: MatrixSdkCryptoApi,
  session: MatrixSession,
  signal: AbortSignal,
): Promise<EncryptionTrustAssessment> {
  throwIfAborted(signal);
  const extendedCrypto = crypto as MatrixSdkCryptoApi & {
    getSessionBackupPrivateKey?(): Promise<Uint8Array | null>;
    isKeyBackupTrusted?(info: { readonly version?: string }): Promise<{
      readonly trusted: boolean;
      readonly matchesDecryptionKey: boolean;
    }>;
  };
  const [device, secretStorage, crossSigning, activeBackup, backupInfo, backupKey] = await Promise.all([
    crypto.getDeviceVerificationStatus(session.userId, session.deviceId),
    crypto.getSecretStorageStatus(),
    crypto.getCrossSigningStatus(),
    crypto.getActiveSessionBackupVersion(),
    crypto.getKeyBackupInfo(),
    extendedCrypto.getSessionBackupPrivateKey?.() ?? Promise.resolve(null),
  ]);
  throwIfAborted(signal);
  let backupTrust:
    | { readonly trusted: boolean; readonly matchesDecryptionKey: boolean }
    | undefined;
  const hasBackupKey = Boolean(backupKey?.byteLength);
  try {
    if (backupInfo) {
      backupTrust = extendedCrypto.isKeyBackupTrusted
        ? await extendedCrypto.isKeyBackupTrusted(backupInfo)
        : {
            trusted: Boolean(activeBackup),
            matchesDecryptionKey: Boolean(backupKey),
          };
    }
  } finally {
    // The SDK returns a copy. The public posture needs only its presence.
    backupKey?.fill(0);
  }
  throwIfAborted(signal);

  const localCrossSigningReady = Object.values(
    crossSigning.privateKeysCachedLocally,
  ).every(Boolean);
  const keyBackup = !backupInfo
    ? "not-configured"
    : backupTrust?.trusted !== true && !(hasBackupKey && backupTrust?.matchesDecryptionKey === true)
      ? "untrusted"
      : !hasBackupKey || backupTrust.matchesDecryptionKey !== true
        ? "locked"
        : "ready";
  const recoveryMethods = await recoveryMethodsForAccount(
    handle,
    secretStorage.defaultKeyId,
  );
  throwIfAborted(signal);
  const backupKeyCount = finiteWorkUnit(
    (backupInfo as { readonly count?: number } | null)?.count,
  );
  return {
    cryptoAvailable: true,
    deviceTrust: device?.isVerified() ? "verified" : "unverified",
    secureRecovery: !secretStorage.defaultKeyId
      ? "not-configured"
      : secretStorage.ready &&
          crossSigning.publicKeysOnDevice &&
          crossSigning.privateKeysInSecretStorage &&
          localCrossSigningReady &&
          keyBackup !== "locked"
        ? "ready"
        : "locked",
    keyBackup,
    ...(recoveryMethods.length > 0 ? { recoveryMethods } : {}),
    ...(backupKeyCount === undefined ? {} : { backupKeyCount }),
    backupEnabled: Boolean(activeBackup),
  };
}

function finiteWorkUnit(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

async function recoveryMethodsForAccount(
  handle: MatrixClientHandle,
  defaultKeyId: string | null,
): Promise<readonly RecoveryMethod[]> {
  if (!defaultKeyId) return [];
  const { client } = handle;
  const eventType = `m.secret_storage.key.${defaultKeyId}`;
  try {
    // The default key ID and its metadata are separate account-data events.
    // An early key ID alone cannot tell us whether a password was configured.
    const keyInfo = client.getAccountData?.(eventType)?.getContent()
      ?? await client.getAccountDataFromServer?.(eventType);
    if (keyInfo?.algorithm !== "m.secret_storage.v1.aes-hmac-sha2") {
      return [];
    }
    const passphrase = objectValue(keyInfo.passphrase);
    return passphrase?.algorithm === "m.pbkdf2"
      ? ["passphrase", "recovery-key"]
      : ["recovery-key"];
  } catch {
    return [];
  }
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

type CrossSigningStatus = Awaited<
  ReturnType<MatrixSdkCryptoApi["getCrossSigningStatus"]>
>;

function localCrossSigningKeysReady(status: CrossSigningStatus): boolean {
  return Object.values(status.privateKeysCachedLocally).every(Boolean);
}

function hasAnyLocalCrossSigningKey(status: CrossSigningStatus): boolean {
  return Object.values(status.privateKeysCachedLocally).some(Boolean);
}

/**
 * Setup is safe only when there is no identity, or when the complete existing
 * identity is already cached locally. Anything partial could make the SDK
 * generate replacement keys, so Delima leaves it untouched.
 */
function isSafeSetupIdentity(status: CrossSigningStatus): boolean {
  if (status.privateKeysInSecretStorage) return false;
  if (status.publicKeysOnDevice) return localCrossSigningKeysReady(status);
  return !hasAnyLocalCrossSigningKey(status);
}

function sameSetupIdentityPosture(
  before: CrossSigningStatus,
  after: CrossSigningStatus,
): boolean {
  return (
    before.publicKeysOnDevice === after.publicKeysOnDevice &&
    before.privateKeysInSecretStorage === after.privateKeysInSecretStorage &&
    localCrossSigningKeysReady(before) === localCrossSigningKeysReady(after) &&
    hasAnyLocalCrossSigningKey(before) === hasAnyLocalCrossSigningKey(after)
  );
}

function isSafeRecoverableIdentity(status: CrossSigningStatus): boolean {
  if (!status.publicKeysOnDevice || !status.privateKeysInSecretStorage) {
    return false;
  }
  const hasAnyLocalKey = hasAnyLocalCrossSigningKey(status);
  return !hasAnyLocalKey || localCrossSigningKeysReady(status);
}

function waitForVerificationReady(
  request: MatrixSdkVerificationRequest,
  signal: AbortSignal,
): Promise<void> {
  if (request.phase === 3 || request.phase === 4 || request.phase === 6) {
    return Promise.resolve();
  }
  if (request.phase === 5) {
    return Promise.reject(
      new EncryptionTrustAdapterError("verification-cancelled", "M_CANCELLED"),
    );
  }
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      const error = new Error("verification-timeout");
      error.name = "TimeoutError";
      void request.cancel().catch(() => undefined);
      reject(error);
    }, Math.min(request.timeout ?? 120_000, 120_000));
    const changed = () => {
      if (request.phase === 3 || request.phase === 4 || request.phase === 6) {
        cleanup();
        resolve();
      } else if (request.phase === 5) {
        cleanup();
        reject(
          new EncryptionTrustAdapterError("verification-cancelled", "M_CANCELLED"),
        );
      }
    };
    const aborted = () => {
      cleanup();
      void request.cancel().catch(() => undefined);
      reject(abortError());
    };
    const cleanup = () => {
      clearTimeout(timeout);
      request.off("change", changed);
      signal.removeEventListener("abort", aborted);
    };
    request.on("change", changed);
    signal.addEventListener("abort", aborted, { once: true });
    changed();
  });
}

function waitForSas(
  verifier: MatrixSdkVerifier,
  verification: Promise<void>,
  signal: AbortSignal,
  request: MatrixSdkVerificationRequest,
): Promise<MatrixSdkSasCallbacks> {
  const current = verifier.getShowSasCallbacks();
  if (current) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    let settled = false;
    const shown = (sas: MatrixSdkSasCallbacks) => {
      cleanup();
      resolve(sas);
    };
    const aborted = () => {
      cleanup();
      verifier.cancel(abortError());
      reject(abortError());
    };
    const timeout = setTimeout(() => {
      cleanup();
      const error = new Error("verification-timeout");
      error.name = "TimeoutError";
      verifier.cancel(error);
      void request.cancel().catch(() => undefined);
      reject(error);
    }, Math.max(1_000, Math.min(request.timeout ?? 120_000, 120_000)));
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      verifier.off("show_sas", shown);
      signal.removeEventListener("abort", aborted);
    };
    verifier.on("show_sas", shown);
    signal.addEventListener("abort", aborted, { once: true });
    void verification.then(
      () => {
        if (settled) return;
        cleanup();
        reject(
          new EncryptionTrustAdapterError(
            "verification-cancelled",
            "M_CANCELLED",
          ),
        );
      },
      (error: unknown) => {
        if (settled) return;
        cleanup();
        reject(error);
      },
    );
  });
}

function waitForSasDecision(
  decision: Promise<VerificationSasDecision>,
  verification: Promise<void>,
  signal: AbortSignal,
): Promise<VerificationSasDecision> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      callback();
    };
    const aborted = () => finish(() => reject(abortError()));

    // Attach the user decision first. Some test doubles (and a verifier which
    // already has SAS callbacks) return an already-settled verification promise.
    void decision.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
    void verification.then(
      () =>
        finish(() =>
          reject(new EncryptionTrustAdapterError(
            "verification-cancelled",
            "M_CANCELLED",
          )),
        ),
      (error: unknown) => finish(() => reject(error)),
    );
    if (signal.aborted) {
      aborted();
    } else {
      signal.addEventListener("abort", aborted, { once: true });
    }
  });
}

function safeSasPresentation(
  callbacks: MatrixSdkSasCallbacks,
): VerificationSasPresentation | undefined {
  const emoji =
    callbacks.sas.emoji?.length === 7 &&
    callbacks.sas.emoji.every(
      ([symbol, name]) => Boolean(symbol.trim()) && Boolean(name.trim()),
    )
      ? callbacks.sas.emoji.map(([symbol, name]) => ({ symbol, name }))
      : undefined;
  const decimal = callbacks.sas.decimal;
  const safeDecimal =
    decimal?.length === 3 &&
    decimal.every(
      (value) => Number.isInteger(value) && value >= 1_000 && value <= 9_999,
    )
      ? decimal
      : undefined;
  if (!emoji && !safeDecimal) return undefined;
  return {
    ...(emoji ? { emoji } : {}),
    ...(safeDecimal ? { decimal: safeDecimal } : {}),
  };
}

interface UiaData {
  readonly session?: string;
  readonly completed?: readonly string[];
  readonly flows?: readonly { readonly stages?: readonly string[] }[];
}

function uiaData(error: unknown): UiaData | undefined {
  const record = objectValue(error);
  const data = objectValue(record?.data) ?? record;
  if (!data) return undefined;
  return {
    ...(typeof data.session === "string" ? { session: data.session } : {}),
    ...(Array.isArray(data.completed)
      ? {
          completed: data.completed.filter(
            (value): value is string => typeof value === "string",
          ),
        }
      : {}),
    ...(Array.isArray(data.flows)
      ? {
          flows: data.flows
            .map(objectValue)
            .filter((value): value is Record<string, unknown> => Boolean(value))
            .map((flow) => ({
              stages: Array.isArray(flow.stages)
                ? flow.stages.filter(
                    (value): value is string => typeof value === "string",
                  )
                : [],
            })),
        }
      : {}),
  };
}

async function authenticateSigningKeys(
  makeRequest: (auth: Record<string, unknown> | null) => Promise<void>,
  session: MatrixSession,
  context: SecureRecoverySetupContext,
): Promise<void> {
  try {
    await makeRequest(null);
    return;
  } catch (error) {
    const data = uiaData(error);
    const completed = new Set(data?.completed ?? []);
    const viableFlows = (data?.flows ?? []).map((flow) =>
      (flow.stages ?? []).filter((stage) => !completed.has(stage)),
    );
    if (viableFlows.some((stages) => stages.length === 0)) {
      await makeRequest(data?.session ? { session: data.session } : {});
      return;
    }
    if (viableFlows.some((stages) => stages.length === 1 && stages[0] === "m.login.dummy")) {
      await makeRequest({
        type: "m.login.dummy",
        ...(data?.session ? { session: data.session } : {}),
      });
      return;
    }
    if (viableFlows.some((stages) => stages.length === 1 && stages[0] === "m.login.password")) {
      const password = await context.requestAccountPassword?.();
      if (password === null || password === undefined) throw abortError();
      throwIfAborted(context.signal);
      await makeRequest({
        type: "m.login.password",
        identifier: { type: "m.id.user", user: session.userId },
        password,
        ...(data?.session ? { session: data.session } : {}),
      });
      return;
    }
    throw new EncryptionTrustAdapterError("authorization", "M_FORBIDDEN");
  }
}

export class MatrixEncryptionTrustAdapter implements EncryptionTrustAdapter {
  public constructor(
    private readonly handle: MatrixClientHandle,
    private readonly session: MatrixSession,
    private readonly presentVerificationSas: PresentVerificationSas,
    private readonly takeIncomingVerificationRequest?: () =>
      | MatrixSdkVerificationRequest
      | undefined,
  ) {}

  public async inspect(
    context: EncryptionTrustAdapterContext,
  ): Promise<EncryptionTrustAssessment> {
    context.reportProgress({ step: "checking" });
    return inspectAssessment(
      this.handle,
      cryptoFor(this.handle),
      this.session,
      context.signal,
    );
  }

  public async verifyCurrentDevice(
    context: EncryptionTrustAdapterContext,
  ): Promise<EncryptionTrustAssessment> {
    const crypto = cryptoFor(this.handle);
    context.reportProgress({ step: "requesting-device" });
    const incoming = this.takeIncomingVerificationRequest?.();
    const request =
      incoming?.pending &&
      incoming.otherUserId === this.session.userId &&
      incoming.phase !== 5 &&
      incoming.phase !== 6
        ? incoming
        : await crypto.requestOwnUserVerification();
    throwIfAborted(context.signal);
    if (request === incoming && request.phase <= 2) {
      await request.accept();
      throwIfAborted(context.signal);
    }
    if (request.phase <= 2) {
      context.reportProgress({ step: "waiting-for-device" });
      await waitForVerificationReady(request, context.signal);
    }
    if (request.phase === 6) {
      return inspectAssessment(this.handle, crypto, this.session, context.signal);
    }
    throwIfAborted(context.signal);
    context.reportProgress({ step: "comparing-verification" });
    const verifier =
      request.verifier ?? (await request.startVerification("m.sas.v1"));
    const verification = verifier.verify();
    try {
      const callbacks = await waitForSas(
        verifier,
        verification,
        context.signal,
        request,
      );
      const presentation = safeSasPresentation(callbacks);
      if (!presentation) {
        throw new EncryptionTrustAdapterError(
          "verification-cancelled",
          "M_CANCELLED",
        );
      }
      const decision = await waitForSasDecision(
        this.presentVerificationSas(presentation),
        verification,
        context.signal,
      );
      throwIfAborted(context.signal);
      context.reportProgress({ step: "confirming-device" });
      if (decision === "match") {
        await callbacks.confirm();
        await verification;
      } else {
        if (decision === "mismatch") callbacks.mismatch();
        else callbacks.cancel();
        void verification.catch(() => undefined);
        throw new EncryptionTrustAdapterError(
          "verification-cancelled",
          "M_CANCELLED",
        );
      }
    } catch (error) {
      if (!verifier.hasBeenCancelled) {
        verifier.cancel(error instanceof Error ? error : abortError());
      }
      // Cancellation should settle the SDK promise, but a defensive adapter
      // must not wait forever if a verifier implementation fails to do so.
      void verification.catch(() => undefined);
      throw error;
    }
    return inspectAssessment(
      this.handle,
      crypto,
      this.session,
      context.signal,
    );
  }

  public async setupSecureRecovery(
    context: SecureRecoverySetupContext,
  ): Promise<EncryptionTrustAssessment> {
    const crypto = cryptoFor(this.handle);
    const secretStorage = this.handle.secretStorage;
    if (!secretStorage) {
      throw new EncryptionTrustAdapterError("crypto-unavailable");
    }
    const [existingStorage, existingBackup, existingCrossSigning] = await Promise.all([
      crypto.getSecretStorageStatus(),
      crypto.getKeyBackupInfo(),
      crypto.getCrossSigningStatus(),
    ]);
    throwIfAborted(context.signal);
    if (
      existingStorage.defaultKeyId ||
      existingBackup ||
      !isSafeSetupIdentity(existingCrossSigning)
    ) {
      throw new EncryptionTrustAdapterError("recovery-already-configured");
    }
    context.reportProgress({ step: "creating-recovery" });
    const generated = await crypto.createRecoveryKeyFromPassphrase(context.decryptionPassword);
    try {
      if (!generated.encodedPrivateKey) {
        throw new EncryptionTrustAdapterError("unknown");
      }
      const decision = await context.presentGeneratedRecoveryKey(
        generated.encodedPrivateKey,
      );
      if (decision !== "confirmed-saved") throw abortError();
      throwIfAborted(context.signal);

      // The confirmation dialog can remain open for a long time. Re-check the
      // account immediately before mutation so a concurrent setup cannot be
      // overwritten.
      const [currentStorage, currentBackup, currentCrossSigning] =
        await Promise.all([
          crypto.getSecretStorageStatus(),
          crypto.getKeyBackupInfo(),
          crypto.getCrossSigningStatus(),
        ]);
      throwIfAborted(context.signal);
      if (
        currentStorage.defaultKeyId ||
        currentBackup ||
        !isSafeSetupIdentity(currentCrossSigning) ||
        !sameSetupIdentityPosture(
          existingCrossSigning,
          currentCrossSigning,
        )
      ) {
        throw new EncryptionTrustAdapterError("recovery-already-configured");
      }

      if (!currentCrossSigning.publicKeysOnDevice) {
        context.reportProgress({ step: "saving-cross-signing" });
        await crypto.bootstrapCrossSigning({
          authUploadDeviceSigningKeys: (makeRequest) =>
            authenticateSigningKeys(makeRequest, this.session, context),
        });
        throwIfAborted(context.signal);
        const createdIdentity = await crypto.getCrossSigningStatus();
        if (
          !createdIdentity.publicKeysOnDevice ||
          !localCrossSigningKeysReady(createdIdentity)
        ) {
          throw new EncryptionTrustAdapterError(
            "authorization",
            "M_FORBIDDEN",
          );
        }
      }

      await secretStorage.withRawKey(generated.privateKey, async () => {
        await crypto.bootstrapSecretStorage({
          createSecretStorageKey: async () => generated,
          setupNewKeyBackup: true,
          setupNewSecretStorage: true,
        });
        throwIfAborted(context.signal);
        context.reportProgress({ step: "enabling-backup" });
        await crypto.checkKeyBackupAndEnable();
      });
    } finally {
      generated.privateKey.fill(0);
    }
    return inspectAssessment(
      this.handle,
      crypto,
      this.session,
      context.signal,
    );
  }

  public async recoverSecureHistory(
    context: SecureHistoryRecoveryContext,
  ): Promise<EncryptionTrustAssessment> {
    const crypto = cryptoFor(this.handle);
    const secretStorage = this.handle.secretStorage;
    if (!secretStorage) {
      throw new EncryptionTrustAdapterError("crypto-unavailable");
    }
    const finishReadiness = diagnostics.mark("recovery-readiness");
    context.reportProgress({ step: "unlocking-storage" });
    // The first status check can perform several serial account-data reads.
    // Start refreshing our public identity alongside those reads during initial
    // sync, so a missing identity does not add another network round trip.
    const refreshIdentity = () => {
      const finishRefresh = diagnostics.mark("recovery-readiness-refresh");
      return crypto.userHasCrossSigningKeys!(this.session.userId, true).finally(finishRefresh);
    };
    const earlyRefresh = this.handle.client.isInitialSyncComplete?.() === false && crypto.userHasCrossSigningKeys
      ? refreshIdentity().then(
          () => ({ ok: true as const }),
          (error: unknown) => ({ ok: false as const, error }),
        )
      : undefined;
    const finishInitial = diagnostics.mark("recovery-readiness-initial");
    let [defaultKeyId, crossSigning] = await Promise.all([
      getRecoveryKeyId(this.handle, crypto),
      crypto.getCrossSigningStatus(),
    ]).finally(finishInitial);
    // Account data and the Rust crypto identity can arrive at different times
    // during first sync. Refresh the public identity before giving up, but
    // never bootstrap an identity with only some private keys cached.
    if ((!defaultKeyId || !isSafeRecoverableIdentity(crossSigning)) &&
        (!hasAnyLocalCrossSigningKey(crossSigning) || localCrossSigningKeysReady(crossSigning))) {
      if (!crossSigning.publicKeysOnDevice && crypto.userHasCrossSigningKeys) {
        if (earlyRefresh) {
          const refreshed = await earlyRefresh;
          if (!refreshed.ok) throw refreshed.error;
        } else {
          await refreshIdentity();
        }
      }
      for (const delay of [0, 250, 500, 1000, 2000, 2000]) {
        throwIfAborted(context.signal);
        if (delay) {
          const finishWait = diagnostics.mark("recovery-readiness-wait");
          await waitForRecoveryState(delay, context.signal).finally(finishWait);
        }
        const finishPoll = diagnostics.mark("recovery-readiness-poll");
        [defaultKeyId, crossSigning] = await Promise.all([
          getRecoveryKeyId(this.handle, crypto),
          crypto.getCrossSigningStatus(),
        ]).finally(finishPoll);
        if (defaultKeyId && isSafeRecoverableIdentity(crossSigning)) break;
        if (hasAnyLocalCrossSigningKey(crossSigning) && !localCrossSigningKeysReady(crossSigning)) break;
      }
    }
    if (!defaultKeyId) {
      throw new EncryptionTrustAdapterError(
        "recovery-not-configured",
        "M_NOT_FOUND",
      );
    }
    if (!isSafeRecoverableIdentity(crossSigning)) {
      throw new EncryptionTrustAdapterError(
        "recovery-not-configured",
        "M_NOT_FOUND",
      );
    }
    finishReadiness();
    let enablingBackupReported = false;
    await context.withRecoveryCredential(async (kind, secret) =>
      secretStorage.withCredential(kind, secret, async () => {
        const [currentIdentity, currentBackup] = await Promise.all([
          crypto.getCrossSigningStatus(),
          crypto.getKeyBackupInfo(),
        ]);
        if (!isSafeRecoverableIdentity(currentIdentity)) {
          throw new EncryptionTrustAdapterError(
            "recovery-not-configured",
            "M_NOT_FOUND",
          );
        }
        if (!localCrossSigningKeysReady(currentIdentity)) {
          context.reportProgress({ step: "restoring-identity" });
          const finishIdentity = diagnostics.mark("recovery-identity");
          try {
            await crypto.bootstrapCrossSigning({});
          } finally {
            finishIdentity();
          }
          throwIfAborted(context.signal);
          const restoredIdentity = await crypto.getCrossSigningStatus();
          if (
            !isSafeRecoverableIdentity(restoredIdentity) ||
            !localCrossSigningKeysReady(restoredIdentity)
          ) {
            throw new EncryptionTrustAdapterError(
              "recovery-not-configured",
              "M_NOT_FOUND",
            );
          }
        }

        throwIfAborted(context.signal);
        const finishBackup = diagnostics.mark("recovery-backup");
        if (currentBackup) {
          await crypto.loadSessionBackupPrivateKeyFromSecretStorage().finally(finishBackup);
        } else {
          context.reportProgress({ step: "enabling-backup" });
          enablingBackupReported = true;
          await crypto.bootstrapSecretStorage({
            setupNewKeyBackup: true,
            setupNewSecretStorage: false,
          }).finally(finishBackup);
          throwIfAborted(context.signal);
          if (!(await crypto.getKeyBackupInfo())) {
            throw new EncryptionTrustAdapterError(
              "backup-untrusted",
              "M_UNTRUSTED_BACKUP",
            );
          }
        }
      }, defaultKeyId),
    );
    throwIfAborted(context.signal);
    if (!enablingBackupReported) {
      context.reportProgress({ step: "enabling-backup" });
    }
    const finishAssessment = diagnostics.mark("recovery-assessment");
    await crypto.checkKeyBackupAndEnable();
    context.reportProgress({ step: "finishing" });
    const assessment = await inspectAssessment(
      this.handle,
      crypto,
      this.session,
      context.signal,
    );
    finishAssessment();
    if (assessment.keyBackup === "untrusted") {
      throw new EncryptionTrustAdapterError(
        "backup-untrusted",
        "M_UNTRUSTED_BACKUP",
      );
    }
    return assessment;
  }
}
