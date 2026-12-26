import { diagnostics } from "./diagnostics";
import {
  createEncryptionTrustIssue,
  initialEncryptionTrustState,
  sanitizeEncryptionTrustAssessment,
  transitionEncryptionTrustState,
  type EncryptionTrustAssessment,
  type EncryptionTrustIssue,
  type EncryptionTrustIssueCode,
  type EncryptionTrustOperation,
  type EncryptionTrustProgress,
  type EncryptionTrustState,
} from "../domain/encryption-trust";

export type RecoveryCredentialKind = "recovery-key" | "passphrase";

/**
 * A credential is exposed only inside this callback. Implementations must not
 * log it, cache it, include it in errors, or place it in application state.
 */
export type UseRecoveryCredential = <T>(
  consumer: (kind: RecoveryCredentialKind, secret: string) => Promise<T>,
) => Promise<T>;

export type GeneratedRecoveryKeyDecision = "confirmed-saved" | "cancelled";

/** Requested only when the homeserver requires password UIA for signing keys. */
export type RequestAccountPassword = () => Promise<string | null>;

/**
 * Called directly by the crypto adapter while it owns the generated key. The
 * application should present it, await explicit confirmation, then discard it.
 */
export type PresentGeneratedRecoveryKey = (
  recoveryKey: string,
) => Promise<GeneratedRecoveryKeyDecision>;

export interface EncryptionTrustAdapterContext {
  readonly signal: AbortSignal;
  readonly reportProgress: (progress: EncryptionTrustProgress) => void;
}

export interface SecureRecoverySetupContext
  extends EncryptionTrustAdapterContext {
  readonly presentGeneratedRecoveryKey: PresentGeneratedRecoveryKey;
  readonly requestAccountPassword?: RequestAccountPassword;
  readonly decryptionPassword?: string;
}

export interface SecureHistoryRecoveryContext
  extends EncryptionTrustAdapterContext {
  readonly withRecoveryCredential: UseRecoveryCredential;
}

/**
 * Narrow integration seam for matrix-js-sdk's CryptoApi. The eventual SDK
 * adapter owns verification-request events, secret-storage callbacks, and key
 * disposal; this service owns public state, interruption, and safe failures.
 */
export interface EncryptionTrustAdapter {
  inspect(
    context: EncryptionTrustAdapterContext,
  ): Promise<EncryptionTrustAssessment>;
  verifyCurrentDevice(
    context: EncryptionTrustAdapterContext,
  ): Promise<EncryptionTrustAssessment>;
  setupSecureRecovery(
    context: SecureRecoverySetupContext,
  ): Promise<EncryptionTrustAssessment>;
  recoverSecureHistory(
    context: SecureHistoryRecoveryContext,
  ): Promise<EncryptionTrustAssessment>;
}

export interface SecureRecoverySetupRequest {
  readonly presentGeneratedRecoveryKey: PresentGeneratedRecoveryKey;
  readonly requestAccountPassword?: RequestAccountPassword;
  readonly decryptionPassword?: string;
}

export interface SecureHistoryRecoveryRequest {
  readonly withRecoveryCredential: UseRecoveryCredential;
}

export type EncryptionTrustRetryInput =
  | {
      readonly operation: "setup-recovery";
      readonly request: SecureRecoverySetupRequest;
    }
  | {
      readonly operation: "recover-history";
      readonly request: SecureHistoryRecoveryRequest;
    };

export type EncryptionTrustListener = (state: EncryptionTrustState) => void;

interface SafeErrorFacts {
  readonly errcode?: string;
  readonly httpStatus?: number;
  readonly name?: string;
  readonly adapterCode?: EncryptionTrustIssueCode;
}

/** An adapter may throw this to provide a safe, finite error classification. */
export class EncryptionTrustAdapterError extends Error {
  public override readonly name = "EncryptionTrustAdapterError";

  public constructor(
    public readonly code: EncryptionTrustIssueCode,
    public readonly technicalCode?: string,
  ) {
    // A fixed message prevents secrets from being reflected through Error APIs.
    super("Encryption trust adapter operation failed");
  }
}

export class EncryptionTrustRetryInputError extends Error {
  public override readonly name = "EncryptionTrustRetryInputError";

  public constructor(public readonly operation: EncryptionTrustOperation) {
    super(`A fresh ${operation} input is required to retry this operation.`);
  }
}

export interface EncryptionTrustServiceOptions {
  readonly now?: () => number;
}

/**
 * Coordinates one crypto-account operation at a time. Starting another
 * operation cancels the first, and operation tokens suppress all stale SDK
 * callbacks that arrive after cancellation.
 */
export class EncryptionTrustService {
  private state: EncryptionTrustState;
  private readonly listeners = new Set<EncryptionTrustListener>();
  private readonly now: () => number;
  private controller?: AbortController;
  private operationToken = 0;

  public constructor(
    private readonly adapter: EncryptionTrustAdapter,
    options: EncryptionTrustServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.state = initialEncryptionTrustState(this.now());
  }

  public getState(): EncryptionTrustState {
    return this.state;
  }

  public subscribe(listener: EncryptionTrustListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public inspect(): Promise<EncryptionTrustState> {
    return this.run("inspect", 1, (context) => this.adapter.inspect(context));
  }

  public verifyCurrentDevice(): Promise<EncryptionTrustState> {
    return this.run("verify-device", 1, (context) =>
      this.adapter.verifyCurrentDevice(context),
    );
  }

  public setupSecureRecovery(
    request: SecureRecoverySetupRequest,
  ): Promise<EncryptionTrustState> {
    return this.run("setup-recovery", 1, (context) =>
      this.adapter.setupSecureRecovery({
        ...context,
        presentGeneratedRecoveryKey: request.presentGeneratedRecoveryKey,
        requestAccountPassword: request.requestAccountPassword,
        decryptionPassword: request.decryptionPassword,
      }),
    );
  }

  public recoverSecureHistory(
    request: SecureHistoryRecoveryRequest,
  ): Promise<EncryptionTrustState> {
    return this.run("recover-history", 1, async (context) => {
      diagnostics.clearRecoveryTimings();
      const finish = diagnostics.mark("recovery-total");
      try {
        return await this.adapter.recoverSecureHistory({
          ...context,
          withRecoveryCredential: request.withRecoveryCredential,
        });
      } finally {
        finish();
      }
    });
  }

  /**
   * Retries the last recoverable operation. Secret-bearing operations require
   * fresh callback-scoped input; prior callbacks are intentionally not kept.
   */
  public retryLast(
    input?: EncryptionTrustRetryInput,
  ): Promise<EncryptionTrustState> {
    const retry = this.state.retry;
    if (!retry) return Promise.resolve(this.state);

    switch (retry.operation) {
      case "inspect":
        return this.run("inspect", retry.nextAttempt, (context) =>
          this.adapter.inspect(context),
        );
      case "verify-device":
        return this.run("verify-device", retry.nextAttempt, (context) =>
          this.adapter.verifyCurrentDevice(context),
        );
      case "setup-recovery":
        if (input?.operation !== "setup-recovery") {
          return Promise.reject(
            new EncryptionTrustRetryInputError("setup-recovery"),
          );
        }
        return this.run("setup-recovery", retry.nextAttempt, (context) =>
          this.adapter.setupSecureRecovery({
            ...context,
            presentGeneratedRecoveryKey:
              input.request.presentGeneratedRecoveryKey,
            requestAccountPassword: input.request.requestAccountPassword,
            decryptionPassword: input.request.decryptionPassword,
          }),
        );
      case "recover-history":
        if (input?.operation !== "recover-history") {
          return Promise.reject(
            new EncryptionTrustRetryInputError("recover-history"),
          );
        }
        return this.run("recover-history", retry.nextAttempt, (context) =>
          this.adapter.recoverSecureHistory({
            ...context,
            withRecoveryCredential: input.request.withRecoveryCredential,
          }),
        );
    }
  }

  /** Returns false when no operation was active. */
  public interrupt(): boolean {
    const operation = this.state.activeOperation;
    const attempt = this.state.attempt;
    if (!operation || attempt === undefined) return false;

    this.operationToken += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.dispatch({
      type: "operation-interrupted",
      operation,
      attempt,
      at: this.now(),
    });
    return true;
  }

  public reset(): void {
    this.operationToken += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.dispatch({ type: "reset", at: this.now() });
  }

  public dispose(): void {
    this.operationToken += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.listeners.clear();
    this.state = initialEncryptionTrustState(this.now());
  }

  private async run(
    operation: EncryptionTrustOperation,
    attempt: number,
    invoke: (
      context: EncryptionTrustAdapterContext,
    ) => Promise<EncryptionTrustAssessment>,
  ): Promise<EncryptionTrustState> {
    this.operationToken += 1;
    const token = this.operationToken;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;

    if (process.env.NODE_ENV === "development" && operation === "recover-history") {
      try { sessionStorage.removeItem("delima-recovery-diagnostic"); } catch { /* Storage may be unavailable. */ }
    }
    this.dispatch({
      type: "operation-started",
      operation,
      attempt,
      at: this.now(),
    });

    const reportProgress = (progress: EncryptionTrustProgress): void => {
      if (!this.isCurrent(token, controller)) return;
      this.dispatch({
        type: "operation-progressed",
        operation,
        progress,
        at: this.now(),
      });
    };

    try {
      const assessment = await invoke({
        signal: controller.signal,
        reportProgress,
      });
      if (!this.isCurrent(token, controller)) return this.state;
      this.controller = undefined;
      this.dispatch({
        type: "operation-succeeded",
        operation,
        assessment: sanitizeEncryptionTrustAssessment(assessment),
        at: this.now(),
      });
    } catch (error: unknown) {
      if (!this.isCurrent(token, controller)) return this.state;
      this.controller = undefined;
      if (controller.signal.aborted || isAbortError(error)) {
        this.dispatch({
          type: "operation-interrupted",
          operation,
          attempt,
          at: this.now(),
        });
      } else {
        const issue = mapEncryptionTrustError(error, operation);
        if (process.env.NODE_ENV === "development" && operation === "recover-history") {
          const name = safeErrorFacts(error).name;
          const knownNames = ["InvalidRecoveryKeyError", "DecryptionKeyDoesNotMatchError", "TypeError", "NetworkError", "TimeoutError", "EncryptionTrustAdapterError"];
          const diagnostic = {
            step: this.state.progress?.step ?? "starting",
            issue: issue.code,
            error: name && knownNames.includes(name) ? name : "other",
          };
          try { sessionStorage.setItem("delima-recovery-diagnostic", JSON.stringify(diagnostic)); } catch { /* Storage may be unavailable. */ }
          console.warn("[Delima recovery diagnostic]", diagnostic);
        }
        this.dispatch({
          type: "operation-failed",
          operation,
          issue,
          attempt,
          at: this.now(),
        });
      }
    }
    return this.state;
  }

  private isCurrent(token: number, controller: AbortController): boolean {
    return this.operationToken === token && this.controller === controller;
  }

  private dispatch(event: Parameters<typeof transitionEncryptionTrustState>[1]): void {
    const next = transitionEncryptionTrustState(this.state, event);
    if (next === this.state) return;
    this.state = next;
    for (const listener of [...this.listeners]) {
      try {
        listener(next);
      } catch {
        // Subscribers cannot break crypto state transitions. Never log listener
        // failures here because an application error could contain user input.
      }
    }
  }
}

/** Maps only constrained facts; raw messages, stacks, and response data stay out. */
export function mapEncryptionTrustError(
  error: unknown,
  operation: EncryptionTrustOperation,
): EncryptionTrustIssue {
  const facts = safeErrorFacts(error);
  const technicalCode = facts.errcode;

  if (facts.adapterCode) {
    return createEncryptionTrustIssue(
      facts.adapterCode,
      operation,
      technicalCode,
    );
  }
  if (
    facts.name === "AbortError" ||
    facts.errcode === "M_USER_CANCELLED" ||
    facts.errcode === "M_CANCELLED"
  ) {
    return createEncryptionTrustIssue(
      operation === "verify-device" ? "verification-cancelled" : "interrupted",
      operation,
      technicalCode,
    );
  }
  if (facts.name === "TimeoutError" || facts.errcode === "M_TIMEOUT") {
    return createEncryptionTrustIssue(
      operation === "verify-device" ? "verification-timeout" : "network",
      operation,
      technicalCode,
    );
  }
  if (
    facts.name === "InvalidRecoveryKeyError" ||
    facts.errcode === "M_BAD_RECOVERY_KEY"
  ) {
    return createEncryptionTrustIssue(
      "credential-rejected",
      operation,
      technicalCode,
    );
  }
  if (facts.errcode === "M_NOT_FOUND") {
    return createEncryptionTrustIssue(
      "recovery-not-configured",
      operation,
      technicalCode,
    );
  }
  if (facts.name === "DecryptionKeyDoesNotMatchError" || facts.errcode === "M_UNTRUSTED_BACKUP") {
    return createEncryptionTrustIssue(
      "backup-untrusted",
      operation,
      technicalCode,
    );
  }
  if (
    facts.errcode === "M_UNKNOWN_TOKEN" ||
    facts.errcode === "M_FORBIDDEN" ||
    facts.httpStatus === 401 ||
    facts.httpStatus === 403
  ) {
    return createEncryptionTrustIssue(
      "authorization",
      operation,
      technicalCode,
    );
  }
  if (
    facts.name === "TypeError" ||
    facts.name === "NetworkError" ||
    facts.httpStatus === 0 ||
    facts.httpStatus === 429 ||
    (facts.httpStatus !== undefined && facts.httpStatus >= 500)
  ) {
    return createEncryptionTrustIssue("network", operation, technicalCode);
  }
  return createEncryptionTrustIssue("unknown", operation, technicalCode);
}

function safeErrorFacts(error: unknown): SafeErrorFacts {
  if (error instanceof EncryptionTrustAdapterError) {
    return {
      adapterCode: error.code,
      errcode: sanitizeTechnicalCode(error.technicalCode),
      name: error.name,
    };
  }
  if (!error || typeof error !== "object") return {};

  const record = error as Record<string, unknown>;
  const nested =
    record.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : undefined;
  return {
    errcode: sanitizeTechnicalCode(
      typeof record.errcode === "string"
        ? record.errcode
        : typeof nested?.errcode === "string"
          ? nested.errcode
          : undefined,
    ),
    httpStatus:
      typeof record.httpStatus === "number"
        ? record.httpStatus
        : typeof record.statusCode === "number"
          ? record.statusCode
          : typeof nested?.status === "number"
            ? nested.status
            : undefined,
    name: typeof record.name === "string" ? record.name : undefined,
  };
}

function sanitizeTechnicalCode(value: string | undefined): string | undefined {
  return value && SAFE_TECHNICAL_CODES.has(value) ? value : undefined;
}

const SAFE_TECHNICAL_CODES = new Set([
  "M_BAD_RECOVERY_KEY",
  "M_CANCELLED",
  "M_FORBIDDEN",
  "M_LIMIT_EXCEEDED",
  "M_NOT_FOUND",
  "M_TIMEOUT",
  "M_UNKNOWN_TOKEN",
  "M_UNTRUSTED_BACKUP",
  "M_USER_CANCELLED",
]);

function isAbortError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { readonly name?: unknown }).name === "AbortError"
  );
}
