/**
 * Public, persistable encryption-account posture. Recovery keys, passphrases,
 * private keys, verification payloads, and raw SDK errors must never be added
 * to this model.
 */
export type DeviceTrustStatus = "unknown" | "unverified" | "verified";

export type SecureRecoveryStatus =
  | "unknown"
  | "not-configured"
  | "locked"
  | "ready";

export type KeyBackupStatus =
  | "unknown"
  | "not-configured"
  | "locked"
  | "untrusted"
  | "ready";

export type RecoveryMethod = "recovery-key" | "passphrase";

export interface EncryptionTrustAssessment {
  readonly cryptoAvailable: boolean;
  readonly deviceTrust: DeviceTrustStatus;
  readonly secureRecovery: SecureRecoveryStatus;
  readonly keyBackup: KeyBackupStatus;
  /** Methods supported by the account's current secret-storage key. */
  readonly recoveryMethods?: readonly RecoveryMethod[];
  /** Server-reported backed-up Megolm session count. Never message content. */
  readonly backupKeyCount?: number;
  /** Whether the SDK is actively uploading new room keys to this backup. */
  readonly backupEnabled?: boolean;
}

export type EncryptionTrustOperation =
  | "inspect"
  | "verify-device"
  | "setup-recovery"
  | "recover-history";

export type EncryptionTrustStep =
  | "checking"
  | "requesting-device"
  | "waiting-for-device"
  | "comparing-verification"
  | "confirming-device"
  | "creating-recovery"
  | "saving-cross-signing"
  | "enabling-backup"
  | "unlocking-storage"
  | "restoring-identity"
  | "restoring-keys"
  | "finishing";

export interface EncryptionTrustProgress {
  readonly step: EncryptionTrustStep;
  /** Optional non-secret work units, for example restored key count. */
  readonly completed?: number;
  readonly total?: number;
}

export type EncryptionTrustIssueCode =
  | "crypto-unavailable"
  | "network"
  | "authorization"
  | "credential-rejected"
  | "verification-cancelled"
  | "verification-timeout"
  | "recovery-not-configured"
  | "recovery-already-configured"
  | "backup-untrusted"
  | "interrupted"
  | "unknown";

export interface EncryptionTrustIssue {
  readonly code: EncryptionTrustIssueCode;
  readonly operation: EncryptionTrustOperation;
  readonly message: string;
  readonly recoverable: boolean;
  /** A constrained protocol code only. Raw error text is deliberately absent. */
  readonly technicalCode?: string;
}

export type EncryptionTrustStatus =
  | "idle"
  | "checking"
  | "working"
  | "action-required"
  | "ready"
  | "unavailable"
  | "interrupted"
  | "error";

export interface EncryptionTrustRetry {
  readonly operation: EncryptionTrustOperation;
  readonly nextAttempt: number;
}

export interface EncryptionTrustState {
  readonly status: EncryptionTrustStatus;
  readonly assessment: EncryptionTrustAssessment;
  readonly changedAt: number;
  readonly revision: number;
  readonly activeOperation?: EncryptionTrustOperation;
  readonly attempt?: number;
  readonly progress?: EncryptionTrustProgress;
  readonly issue?: EncryptionTrustIssue;
  readonly retry?: EncryptionTrustRetry;
}

export type EncryptionTrustEvent =
  | {
      readonly type: "operation-started";
      readonly operation: EncryptionTrustOperation;
      readonly attempt: number;
      readonly at: number;
    }
  | {
      readonly type: "operation-progressed";
      readonly operation: EncryptionTrustOperation;
      readonly progress: EncryptionTrustProgress;
      readonly at: number;
    }
  | {
      readonly type: "operation-succeeded";
      readonly operation: EncryptionTrustOperation;
      readonly assessment: EncryptionTrustAssessment;
      readonly at: number;
    }
  | {
      readonly type: "operation-failed";
      readonly operation: EncryptionTrustOperation;
      readonly issue: EncryptionTrustIssue;
      readonly attempt: number;
      readonly at: number;
    }
  | {
      readonly type: "operation-interrupted";
      readonly operation: EncryptionTrustOperation;
      readonly attempt: number;
      readonly at: number;
    }
  | { readonly type: "reset"; readonly at: number };

const EMPTY_ASSESSMENT: EncryptionTrustAssessment = Object.freeze({
  cryptoAvailable: true,
  deviceTrust: "unknown",
  secureRecovery: "unknown",
  keyBackup: "unknown",
});

export function initialEncryptionTrustState(now = 0): EncryptionTrustState {
  return freezeState({
    status: "idle",
    assessment: EMPTY_ASSESSMENT,
    changedAt: now,
    revision: 0,
  });
}

export function deriveEncryptionTrustStatus(
  assessment: EncryptionTrustAssessment,
): Extract<EncryptionTrustStatus, "action-required" | "ready" | "unavailable"> {
  if (!assessment.cryptoAvailable) return "unavailable";
  if (
    assessment.deviceTrust === "verified" &&
    assessment.secureRecovery === "ready" &&
    assessment.keyBackup === "ready"
  ) {
    return "ready";
  }
  return "action-required";
}

export type EncryptionTrustNextAction =
  | "verify-device"
  | "setup-recovery"
  | "recover-history"
  | "review-backup"
  | "none";

/** Returns a deterministic, security-first remediation order for the UI. */
export function selectNextEncryptionTrustAction(
  assessment: EncryptionTrustAssessment,
): EncryptionTrustNextAction {
  if (!assessment.cryptoAvailable) return "none";
  if (assessment.deviceTrust !== "verified") return "verify-device";
  if (assessment.secureRecovery === "not-configured") return "setup-recovery";
  if (
    assessment.secureRecovery === "locked" ||
    assessment.keyBackup === "locked" ||
    (assessment.secureRecovery === "ready" &&
      assessment.keyBackup === "not-configured")
  ) {
    return assessment.secureRecovery === "locked" ||
      assessment.keyBackup === "locked"
      ? "recover-history"
      : "setup-recovery";
  }
  if (assessment.keyBackup === "untrusted") return "review-backup";
  if (
    assessment.secureRecovery === "unknown" ||
    assessment.keyBackup === "unknown"
  ) {
    return "none";
  }
  return "none";
}

export function transitionEncryptionTrustState(
  current: EncryptionTrustState,
  event: EncryptionTrustEvent,
): EncryptionTrustState {
  if (event.type === "reset") return initialEncryptionTrustState(event.at);

  if (event.type === "operation-started") {
    const isInspection = event.operation === "inspect";
    return freezeState({
      status: isInspection ? "checking" : "working",
      assessment: current.assessment,
      changedAt: event.at,
      revision: current.revision + 1,
      activeOperation: event.operation,
      attempt: Math.max(1, Math.floor(event.attempt)),
      progress: isInspection ? { step: "checking" } : undefined,
    });
  }

  // Late progress/completion from a cancelled or superseded operation is stale.
  if (current.activeOperation !== event.operation) return current;

  if (event.type === "operation-progressed") {
    return freezeState({
      ...current,
      changedAt: event.at,
      revision: current.revision + 1,
      progress: sanitizeEncryptionTrustProgress(event.progress),
    });
  }

  if (event.type === "operation-succeeded") {
    const assessment = sanitizeEncryptionTrustAssessment(event.assessment);
    return freezeState({
      status: deriveEncryptionTrustStatus(assessment),
      assessment,
      changedAt: event.at,
      revision: current.revision + 1,
    });
  }

  if (event.type === "operation-failed") {
    const issue = sanitizeEncryptionTrustIssue(event.issue, event.operation);
    return freezeState({
      status: "error",
      assessment: current.assessment,
      changedAt: event.at,
      revision: current.revision + 1,
      issue,
      retry: issue.recoverable
        ? {
            operation: event.operation,
            nextAttempt: Math.max(2, Math.floor(event.attempt) + 1),
          }
        : undefined,
    });
  }

  return freezeState({
    status: "interrupted",
    assessment: current.assessment,
    changedAt: event.at,
    revision: current.revision + 1,
    issue: createEncryptionTrustIssue("interrupted", event.operation),
    retry: {
      operation: event.operation,
      nextAttempt: Math.max(2, Math.floor(event.attempt) + 1),
    },
  });
}

const ISSUE_MESSAGES: Readonly<Record<EncryptionTrustIssueCode, string>> = {
  "crypto-unavailable": "Encryption is not available for this session.",
  network: "The encryption service could not be reached. Try again.",
  authorization: "Your session cannot make this encryption change. Sign in again.",
  "credential-rejected": "The recovery key or passphrase was not accepted.",
  "verification-cancelled": "Device verification was cancelled.",
  "verification-timeout": "Device verification timed out. Start it again.",
  "recovery-not-configured": "Secure recovery has not been set up for this account.",
  "recovery-already-configured": "Secure recovery already exists. Unlock it instead; Delima did not replace it.",
  "backup-untrusted": "The server key backup could not be trusted.",
  interrupted: "The encryption operation was interrupted.",
  unknown: "The encryption operation could not be completed. Try again.",
};

export function createEncryptionTrustIssue(
  code: EncryptionTrustIssueCode,
  operation: EncryptionTrustOperation,
  technicalCode?: string,
): EncryptionTrustIssue {
  const safeTechnicalCode = sanitizeTechnicalCode(technicalCode);
  return Object.freeze({
    code,
    operation,
    message: ISSUE_MESSAGES[code],
    recoverable:
      code !== "crypto-unavailable" && code !== "authorization",
    ...(safeTechnicalCode === undefined
      ? {}
      : { technicalCode: safeTechnicalCode }),
  });
}

/** Reconstructs a strict public shape, dropping unknown adapter properties. */
export function sanitizeEncryptionTrustAssessment(
  value: EncryptionTrustAssessment,
): EncryptionTrustAssessment {
  const recoveryMethods = Array.isArray(value.recoveryMethods)
    ? [...new Set(value.recoveryMethods.filter(isRecoveryMethod))]
    : [];
  const backupKeyCount = sanitizeWorkUnit(value.backupKeyCount);
  return Object.freeze({
    cryptoAvailable: value.cryptoAvailable === true,
    deviceTrust: isDeviceTrustStatus(value.deviceTrust)
      ? value.deviceTrust
      : "unknown",
    secureRecovery: isSecureRecoveryStatus(value.secureRecovery)
      ? value.secureRecovery
      : "unknown",
    keyBackup: isKeyBackupStatus(value.keyBackup) ? value.keyBackup : "unknown",
    ...(recoveryMethods.length > 0
      ? { recoveryMethods: Object.freeze(recoveryMethods) }
      : {}),
    ...(backupKeyCount === undefined ? {} : { backupKeyCount }),
    ...(typeof value.backupEnabled === "boolean"
      ? { backupEnabled: value.backupEnabled }
      : {}),
  });
}

function sanitizeEncryptionTrustProgress(
  value: EncryptionTrustProgress,
): EncryptionTrustProgress {
  const completed = sanitizeWorkUnit(value.completed);
  const total = sanitizeWorkUnit(value.total);
  return Object.freeze({
    step: isEncryptionTrustStep(value.step) ? value.step : "finishing",
    ...(completed === undefined ? {} : { completed }),
    ...(total === undefined ? {} : { total }),
  });
}

function sanitizeEncryptionTrustIssue(
  value: EncryptionTrustIssue,
  operation: EncryptionTrustOperation,
): EncryptionTrustIssue {
  return createEncryptionTrustIssue(
    isEncryptionTrustIssueCode(value.code) ? value.code : "unknown",
    operation,
    value.technicalCode,
  );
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

function sanitizeWorkUnit(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function isDeviceTrustStatus(value: unknown): value is DeviceTrustStatus {
  return value === "unknown" || value === "unverified" || value === "verified";
}

function isSecureRecoveryStatus(value: unknown): value is SecureRecoveryStatus {
  return (
    value === "unknown" ||
    value === "not-configured" ||
    value === "locked" ||
    value === "ready"
  );
}

function isKeyBackupStatus(value: unknown): value is KeyBackupStatus {
  return (
    value === "unknown" ||
    value === "not-configured" ||
    value === "locked" ||
    value === "untrusted" ||
    value === "ready"
  );
}

function isRecoveryMethod(value: unknown): value is RecoveryMethod {
  return value === "recovery-key" || value === "passphrase";
}

function isEncryptionTrustStep(value: unknown): value is EncryptionTrustStep {
  return (
    value === "checking" ||
    value === "requesting-device" ||
    value === "waiting-for-device" ||
    value === "comparing-verification" ||
    value === "confirming-device" ||
    value === "creating-recovery" ||
    value === "saving-cross-signing" ||
    value === "enabling-backup" ||
    value === "unlocking-storage" ||
    value === "restoring-identity" ||
    value === "restoring-keys" ||
    value === "finishing"
  );
}

function isEncryptionTrustIssueCode(
  value: unknown,
): value is EncryptionTrustIssueCode {
  return (
    value === "crypto-unavailable" ||
    value === "network" ||
    value === "authorization" ||
    value === "credential-rejected" ||
    value === "verification-cancelled" ||
    value === "verification-timeout" ||
    value === "recovery-not-configured" ||
    value === "recovery-already-configured" ||
    value === "backup-untrusted" ||
    value === "interrupted" ||
    value === "unknown"
  );
}

function freezeState(state: EncryptionTrustState): EncryptionTrustState {
  if (state.progress && !Object.isFrozen(state.progress)) {
    Object.freeze(state.progress);
  }
  if (state.issue && !Object.isFrozen(state.issue)) Object.freeze(state.issue);
  if (state.retry && !Object.isFrozen(state.retry)) Object.freeze(state.retry);
  return Object.freeze(state);
}
