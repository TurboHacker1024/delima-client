import { describe, expect, it, vi } from "vitest";
import {
  initialEncryptionTrustState,
  selectNextEncryptionTrustAction,
  transitionEncryptionTrustState,
  type EncryptionTrustAssessment,
} from "../../src/domain/encryption-trust";
import {
  EncryptionTrustAdapterError,
  EncryptionTrustRetryInputError,
  EncryptionTrustService,
  mapEncryptionTrustError,
  type EncryptionTrustAdapter,
} from "../../src/services/encryption-trust-service";

const ACTION_REQUIRED: EncryptionTrustAssessment = {
  cryptoAvailable: true,
  deviceTrust: "unverified",
  secureRecovery: "locked",
  keyBackup: "ready",
};

const READY: EncryptionTrustAssessment = {
  cryptoAvailable: true,
  deviceTrust: "verified",
  secureRecovery: "ready",
  keyBackup: "ready",
};

function createAdapter(
  overrides: Partial<EncryptionTrustAdapter> = {},
): EncryptionTrustAdapter {
  return {
    inspect: async () => ACTION_REQUIRED,
    verifyCurrentDevice: async () => READY,
    setupSecureRecovery: async () => READY,
    recoverSecureHistory: async () => READY,
    ...overrides,
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("encryption trust domain", () => {
  it("prioritizes device verification, recovery, and backup remediation", () => {
    expect(selectNextEncryptionTrustAction(ACTION_REQUIRED)).toBe(
      "verify-device",
    );
    expect(
      selectNextEncryptionTrustAction({
        ...ACTION_REQUIRED,
        deviceTrust: "verified",
      }),
    ).toBe("recover-history");
    expect(
      selectNextEncryptionTrustAction({
        ...READY,
        keyBackup: "untrusted",
      }),
    ).toBe("review-backup");
    expect(selectNextEncryptionTrustAction(READY)).toBe("none");
  });

  it("ignores late completion from a superseded operation", () => {
    const checking = transitionEncryptionTrustState(
      initialEncryptionTrustState(0),
      {
        type: "operation-started",
        operation: "inspect",
        attempt: 1,
        at: 1,
      },
    );
    const verifying = transitionEncryptionTrustState(checking, {
      type: "operation-started",
      operation: "verify-device",
      attempt: 1,
      at: 2,
    });
    const stale = transitionEncryptionTrustState(verifying, {
      type: "operation-succeeded",
      operation: "inspect",
      assessment: READY,
      at: 3,
    });
    expect(stale).toBe(verifying);
  });
});

describe("EncryptionTrustService", () => {
  it("publishes sanitized progress and a ready assessment", async () => {
    const states: string[] = [];
    const service = new EncryptionTrustService(
      createAdapter({
        verifyCurrentDevice: async ({ reportProgress }) => {
          reportProgress({ step: "waiting-for-device" });
          reportProgress({
            step: "comparing-verification",
            completed: 2.9,
            total: 3,
          });
          return READY;
        },
      }),
      { now: () => 10 },
    );
    service.subscribe((state) => {
      states.push(`${state.status}:${state.progress?.step ?? "done"}`);
    });

    const state = await service.verifyCurrentDevice();

    expect(states).toEqual([
      "working:done",
      "working:waiting-for-device",
      "working:comparing-verification",
      "ready:done",
    ]);
    expect(state).toMatchObject({ status: "ready", assessment: READY });
    expect(state.activeOperation).toBeUndefined();
    expect(state.progress).toBeUndefined();
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state.assessment)).toBe(true);
  });

  it("drops unknown adapter fields so secrets cannot enter public state", async () => {
    const recoveryKey = "EsTe secret recovery key must never persist";
    const service = new EncryptionTrustService(
      createAdapter({
        inspect: async () =>
          ({
            ...ACTION_REQUIRED,
            recoveryKey,
            nested: { passphrase: recoveryKey },
          }) as EncryptionTrustAssessment,
      }),
      { now: () => 1 },
    );

    const state = await service.inspect();
    const serialized = JSON.stringify(state);

    expect(state.assessment).toEqual(ACTION_REQUIRED);
    expect(Object.keys(state.assessment)).toEqual([
      "cryptoAvailable",
      "deviceTrust",
      "secureRecovery",
      "keyBackup",
    ]);
    expect(serialized).not.toContain(recoveryKey);
    expect(serialized).not.toContain("passphrase");
  });

  it("never reflects raw SDK errors or recovery input into state", async () => {
    const secret = "correct horse battery staple";
    const rawError = {
      name: "InvalidRecoveryKeyError",
      message: `Recovery key ${secret} was wrong`,
      stack: `trace includes ${secret}`,
      errcode: `M_BAD_${secret}`,
      data: { response: secret },
    };
    const credentialUsed = vi.fn();
    const withRecoveryCredential = async <T>(
      consumer: (kind: "passphrase", value: string) => Promise<T>,
    ): Promise<T> => {
      credentialUsed();
      return consumer("passphrase", secret);
    };
    const service = new EncryptionTrustService(
      createAdapter({
        recoverSecureHistory: async ({ withRecoveryCredential: access }) => {
          await access(async () => {
            throw rawError;
          });
          return READY;
        },
      }),
      { now: () => 20 },
    );

    const state = await service.recoverSecureHistory({ withRecoveryCredential });
    const serialized = JSON.stringify(state);

    expect(credentialUsed).toHaveBeenCalledOnce();
    expect(state).toMatchObject({
      status: "error",
      issue: {
        code: "credential-rejected",
        message: "The recovery key or passphrase was not accepted.",
        recoverable: true,
      },
      retry: { operation: "recover-history", nextAttempt: 2 },
    });
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain(rawError.message);
    expect(state.issue?.technicalCode).toBeUndefined();
  });

  it("requires fresh secret access when retrying recovery", async () => {
    const firstSecret = "first secret";
    const secondSecret = "second secret";
    const seen: string[] = [];
    let attempt = 0;
    const adapter = createAdapter({
      recoverSecureHistory: async ({ withRecoveryCredential: access }) => {
        attempt += 1;
        await access(async (_kind, value) => {
          seen.push(value);
        });
        if (attempt === 1) {
          throw new EncryptionTrustAdapterError("network", "M_LIMIT_EXCEEDED");
        }
        return READY;
      },
    });
    const service = new EncryptionTrustService(adapter, { now: () => attempt });
    const firstAccess = async <T>(
      consumer: (kind: "passphrase", value: string) => Promise<T>,
    ): Promise<T> => consumer("passphrase", firstSecret);
    const secondAccess = async <T>(
      consumer: (kind: "recovery-key", value: string) => Promise<T>,
    ): Promise<T> => consumer("recovery-key", secondSecret);

    await service.recoverSecureHistory({
      withRecoveryCredential: firstAccess,
    });
    await expect(service.retryLast()).rejects.toBeInstanceOf(
      EncryptionTrustRetryInputError,
    );
    expect(seen).toEqual([firstSecret]);

    const state = await service.retryLast({
      operation: "recover-history",
      request: { withRecoveryCredential: secondAccess },
    });

    expect(seen).toEqual([firstSecret, secondSecret]);
    expect(state.status).toBe("ready");
    expect(JSON.stringify(state)).not.toContain(firstSecret);
    expect(JSON.stringify(state)).not.toContain(secondSecret);
  });

  it("does not retain a generated recovery key callback for retry", async () => {
    const generatedKey = "generated private recovery key";
    const firstPresenter = vi.fn(async () => "confirmed-saved" as const);
    const secondPresenter = vi.fn(async () => "confirmed-saved" as const);
    let attempt = 0;
    const service = new EncryptionTrustService(
      createAdapter({
        setupSecureRecovery: async ({ presentGeneratedRecoveryKey }) => {
          attempt += 1;
          await presentGeneratedRecoveryKey(generatedKey);
          if (attempt === 1) throw new TypeError(`offline ${generatedKey}`);
          return READY;
        },
      }),
      { now: () => attempt },
    );

    await service.setupSecureRecovery({
      presentGeneratedRecoveryKey: firstPresenter,
    });
    await expect(service.retryLast()).rejects.toBeInstanceOf(
      EncryptionTrustRetryInputError,
    );
    expect(firstPresenter).toHaveBeenCalledOnce();

    const state = await service.retryLast({
      operation: "setup-recovery",
      request: { presentGeneratedRecoveryKey: secondPresenter },
    });

    expect(firstPresenter).toHaveBeenCalledOnce();
    expect(secondPresenter).toHaveBeenCalledOnce();
    expect(state.status).toBe("ready");
    expect(JSON.stringify(state)).not.toContain(generatedKey);
  });

  it("interrupts an operation and suppresses late progress and completion", async () => {
    const verification = deferred<EncryptionTrustAssessment>();
    let lateProgress: (() => void) | undefined;
    let now = 0;
    const service = new EncryptionTrustService(
      createAdapter({
        verifyCurrentDevice: async (context) => {
          lateProgress = () =>
            context.reportProgress({ step: "confirming-device" });
          return verification.promise;
        },
      }),
      { now: () => ++now },
    );

    const pending = service.verifyCurrentDevice();
    expect(service.getState().status).toBe("working");
    expect(service.interrupt()).toBe(true);
    expect(service.getState()).toMatchObject({
      status: "interrupted",
      retry: { operation: "verify-device", nextAttempt: 2 },
    });

    lateProgress?.();
    verification.resolve(READY);
    const state = await pending;

    expect(state.status).toBe("interrupted");
    expect(state.progress).toBeUndefined();
    expect(state.assessment.deviceTrust).toBe("unknown");
    expect(service.interrupt()).toBe(false);
  });

  it("isolates subscriber failures and automatically retries safe operations", async () => {
    let attempts = 0;
    const adapter = createAdapter({
      inspect: async () => {
        attempts += 1;
        if (attempts === 1) throw { statusCode: 503, message: "private" };
        return ACTION_REQUIRED;
      },
    });
    const service = new EncryptionTrustService(adapter, { now: () => attempts });
    service.subscribe(() => {
      throw new Error("subscriber private state");
    });

    const failed = await service.inspect();
    expect(failed).toMatchObject({
      status: "error",
      issue: { code: "network", recoverable: true },
      retry: { operation: "inspect", nextAttempt: 2 },
    });

    const recovered = await service.retryLast();
    expect(recovered.status).toBe("action-required");
    expect(attempts).toBe(2);
  });

  it("maps only safe adapter and protocol error facts", () => {
    expect(
      mapEncryptionTrustError(
        new EncryptionTrustAdapterError(
          "backup-untrusted",
          "M_UNTRUSTED_BACKUP",
        ),
        "recover-history",
      ),
    ).toEqual({
      code: "backup-untrusted",
      operation: "recover-history",
      message: "The server key backup could not be trusted.",
      recoverable: true,
      technicalCode: "M_UNTRUSTED_BACKUP",
    });
    expect(mapEncryptionTrustError(
      { name: "DecryptionKeyDoesNotMatchError" }, "recover-history",
    )).toMatchObject({ code: "backup-untrusted" });
    expect(
      mapEncryptionTrustError(
        { errcode: "M_FORBIDDEN", message: "contains a password" },
        "setup-recovery",
      ),
    ).toMatchObject({ code: "authorization", recoverable: false });
  });
});
