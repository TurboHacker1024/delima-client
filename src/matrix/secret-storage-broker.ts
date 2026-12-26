import { diagnostics } from "../services/diagnostics";
import type {
  MatrixRecoveryCredentialKind,
  MatrixSecretStorageBroker,
} from "./sdk-types";

type DecodeRecoveryKey = (value: string) => Uint8Array<ArrayBuffer>;
type DerivePassphrase = (
  passphrase: string,
  salt: string,
  iterations: number,
  numBits?: number,
) => Promise<Uint8Array<ArrayBuffer>>;
type CalculateKeyCheck = (
  key: Uint8Array<ArrayBuffer>,
  iv?: string,
) => Promise<{ readonly mac: string }>;

interface CachedCandidateKey {
  readonly keyId: string;
  readonly key: Uint8Array<ArrayBuffer>;
}

interface ActiveCredential {
  readonly kind: MatrixRecoveryCredentialKind | "raw";
  readonly secret?: string;
  readonly raw?: Uint8Array<ArrayBuffer>;
  readonly preferredKeyId?: string;
  recoveryKey?: Uint8Array<ArrayBuffer>;
  candidate?: CachedCandidateKey;
}

const SECRET_STORAGE_ALGORITHM = "m.secret_storage.v1.aes-hmac-sha2";
const PASSPHRASE_ALGORITHM = "m.pbkdf2";
const RECOVERY_KEY_BYTES = 32;
const MAX_PBKDF2_ITERATIONS = 10_000_000;
const MAX_PBKDF2_SALT_LENGTH = 1_024;
const MAX_KEY_CHECK_LENGTH = 1_024;
const MAX_OFFERED_KEY_CANDIDATES = 8;

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

function invalidRecoveryKey(): Error {
  const error = new Error("invalid-recovery-credential");
  error.name = "InvalidRecoveryKeyError";
  return error;
}

function supportsSecretStorageAlgorithm(
  keyInfo: Record<string, unknown>,
): boolean {
  return keyInfo.algorithm === SECRET_STORAGE_ALGORITHM;
}

interface KeyCheckParameters {
  readonly iv: string;
  readonly mac: string;
}

function keyCheckParameters(
  keyInfo: Record<string, unknown>,
): KeyCheckParameters | undefined {
  const iv = typeof keyInfo.iv === "string" ? keyInfo.iv : undefined;
  const mac = typeof keyInfo.mac === "string" ? keyInfo.mac : undefined;
  if (
    !iv ||
    iv.length > MAX_KEY_CHECK_LENGTH ||
    !mac ||
    mac.length > MAX_KEY_CHECK_LENGTH
  ) {
    return undefined;
  }
  return { iv, mac };
}

function hasNoKeyCheck(keyInfo: Record<string, unknown>): boolean {
  return keyInfo.iv === undefined && keyInfo.mac === undefined;
}

function trimBase64Padding(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0x3d) end -= 1;
  return value.slice(0, end);
}

function equalKeyCheck(left: string, right: string): boolean {
  const normalizedLeft = trimBase64Padding(left);
  const normalizedRight = trimBase64Padding(right);
  const length = Math.max(normalizedLeft.length, normalizedRight.length);
  let difference = normalizedLeft.length ^ normalizedRight.length;
  for (let index = 0; index < length; index += 1) {
    difference |=
      (normalizedLeft.charCodeAt(index) || 0) ^
      (normalizedRight.charCodeAt(index) || 0);
  }
  return difference === 0;
}

interface PassphraseParameters {
  readonly salt: string;
  readonly iterations: number;
  readonly bits?: number;
}

function passphraseParameters(
  keyInfo: Record<string, unknown>,
): PassphraseParameters | undefined {
  const passphrase = objectValue(keyInfo.passphrase);
  const salt =
    typeof passphrase?.salt === "string" ? passphrase.salt : undefined;
  const iterations =
    typeof passphrase?.iterations === "number"
      ? passphrase.iterations
      : undefined;
  const bits =
    typeof passphrase?.bits === "number" ? passphrase.bits : undefined;
  if (
    passphrase?.algorithm !== PASSPHRASE_ALGORITHM ||
    !salt ||
    salt.length > MAX_PBKDF2_SALT_LENGTH ||
    iterations === undefined ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > MAX_PBKDF2_ITERATIONS ||
    (bits !== undefined && bits !== 256)
  ) {
    return undefined;
  }
  return {
    salt,
    iterations,
    ...(bits === undefined ? {} : { bits }),
  };
}

/**
 * Bridges SDK secret-storage callbacks to one callback-scoped credential.
 * Keys are zeroed and discarded after every operation and never enter stores.
 */
export class EphemeralSecretStorageBroker
  implements MatrixSecretStorageBroker
{
  private active?: ActiveCredential;

  public readonly callbacks: MatrixSecretStorageBroker["callbacks"] = {
    getSecretStorageKey: async (options) => {
      const active = this.active;
      const offeredKeys = Object.entries(options.keys);
      if (!active) return null;
      const compatibleKeys = offeredKeys.filter(([, candidate]) => {
        if (!supportsSecretStorageAlgorithm(candidate)) {
          return false;
        }
        // iv/mac are optional in legacy AES SSSS descriptions. A partial or
        // malformed check is never treated as if it were absent.
        if (!keyCheckParameters(candidate) && !hasNoKeyCheck(candidate)) {
          return false;
        }
        return (
          active.kind !== "passphrase" ||
          passphraseParameters(candidate) !== undefined
        );
      });
      const preferredKeyId =
        active.candidate?.keyId ?? active.preferredKeyId;
      const candidates = [
        ...compatibleKeys.filter(([keyId]) => keyId === preferredKeyId),
        ...compatibleKeys.filter(([keyId]) => keyId !== preferredKeyId),
      ].slice(0, MAX_OFFERED_KEY_CANDIDATES);
      if (candidates.length === 0) {
        if (offeredKeys.length > 0) throw invalidRecoveryKey();
        return null;
      }

      for (const [keyId, keyInfo] of candidates) {
        const allowUnchecked =
          hasNoKeyCheck(keyInfo) &&
          (compatibleKeys.length === 1 || keyId === preferredKeyId);
        if (hasNoKeyCheck(keyInfo) && !allowUnchecked) continue;
        const selected = await this.tryCandidate(
          active,
          keyId,
          keyInfo,
          allowUnchecked,
        );
        if (selected) return [keyId, selected.slice()] as const;
      }

      if (active.kind === "recovery-key") {
        active.recoveryKey?.fill(0);
        active.recoveryKey = undefined;
      }
      throw invalidRecoveryKey();
    },
    cacheSecretStorageKey: (_keyId, _keyInfo, key) => {
      if (
        !this.active ||
        this.active.kind !== "raw" ||
        key.byteLength !== RECOVERY_KEY_BYTES
      ) {
        return;
      }
      this.active.candidate?.key.fill(0);
      this.active.candidate = { keyId: _keyId, key: key.slice() };
    },
  };

  public constructor(
    private readonly decodeRecoveryKey: DecodeRecoveryKey,
    private readonly derivePassphrase: DerivePassphrase,
    private readonly calculateKeyCheck: CalculateKeyCheck,
  ) {}

  public async withCredential<T>(
    kind: MatrixRecoveryCredentialKind,
    secret: string,
    action: () => Promise<T>,
    preferredKeyId?: string,
  ): Promise<T> {
    if (this.active) throw new Error("secret-storage-operation-active");
    this.active = {
      kind,
      secret,
      ...(preferredKeyId ? { preferredKeyId } : {}),
    };
    try {
      return await action();
    } finally {
      this.clear();
    }
  }

  public async withRawKey<T>(
    key: Uint8Array<ArrayBuffer>,
    action: () => Promise<T>,
  ): Promise<T> {
    if (this.active) throw new Error("secret-storage-operation-active");
    this.active = { kind: "raw", raw: key.slice() };
    try {
      return await action();
    } finally {
      this.clear();
    }
  }

  public clear(): void {
    this.active?.raw?.fill(0);
    this.active?.recoveryKey?.fill(0);
    this.active?.candidate?.key.fill(0);
    this.active = undefined;
  }

  private async tryCandidate(
    active: ActiveCredential,
    keyId: string,
    keyInfo: Record<string, unknown>,
    allowUnchecked: boolean,
  ): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const cached = active.candidate;
    if (cached?.keyId === keyId) {
      if (await this.matchesKeyInfo(cached.key, keyInfo, allowUnchecked)) {
        return cached.key;
      }
      cached.key.fill(0);
      active.candidate = undefined;
    }

    if (active.kind === "raw") {
      if (
        active.raw?.byteLength === RECOVERY_KEY_BYTES &&
        (await this.matchesKeyInfo(active.raw, keyInfo, allowUnchecked))
      ) {
        return active.raw;
      }
      return undefined;
    }

    if (active.kind === "recovery-key") {
      if (!active.secret) throw invalidRecoveryKey();
      if (!active.recoveryKey) {
        try {
          const decoded = this.decodeRecoveryKey(active.secret.trim());
          if (decoded.byteLength !== RECOVERY_KEY_BYTES) {
            decoded.fill(0);
            throw invalidRecoveryKey();
          }
          active.recoveryKey = decoded;
        } catch {
          throw invalidRecoveryKey();
        }
      }
      return (await this.matchesKeyInfo(
        active.recoveryKey,
        keyInfo,
        allowUnchecked,
      ))
        ? active.recoveryKey
        : undefined;
    }

    if (!active.secret) throw invalidRecoveryKey();
    const parameters = passphraseParameters(keyInfo);
    if (!parameters) throw invalidRecoveryKey();
    const finishDerivation = diagnostics.mark("recovery-derivation");
    const derived = await this.derivePassphrase(
      active.secret,
      parameters.salt,
      parameters.iterations,
      parameters.bits,
    ).finally(finishDerivation);
    let retained = false;
    try {
      if (derived.byteLength !== RECOVERY_KEY_BYTES ||
          !(await this.matchesKeyInfo(derived, keyInfo, allowUnchecked))) {
        return undefined;
      }
      active.candidate = { keyId, key: derived };
      retained = true;
      return derived;
    } finally {
      if (!retained) derived.fill(0);
    }
  }

  private async matchesKeyInfo(
    key: Uint8Array<ArrayBuffer>,
    keyInfo: Record<string, unknown>,
    allowUnchecked: boolean,
  ): Promise<boolean> {
    const parameters = keyCheckParameters(keyInfo);
    if (!parameters) return allowUnchecked && hasNoKeyCheck(keyInfo);
    const calculated = await this.calculateKeyCheck(key, parameters.iv);
    return equalKeyCheck(parameters.mac, calculated.mac);
  }
}
