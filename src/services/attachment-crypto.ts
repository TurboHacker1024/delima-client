import type { MatrixEncryptedFile } from "../domain/media";

interface EncryptedAttachmentPayload {
  readonly data: ArrayBuffer;
  readonly info: Omit<MatrixEncryptedFile, "url">;
}

/** Lazy-load the Matrix-maintained WebCrypto implementation only for media. */
export async function encryptAttachmentPayload(
  plain: ArrayBuffer,
): Promise<EncryptedAttachmentPayload> {
  const { encryptAttachment } = await import("matrix-encrypt-attachment");
  const encrypted = await encryptAttachment(plain);
  if (
    encrypted.info.v !== "v2" ||
    !encrypted.info.hashes?.sha256 ||
    !encrypted.info.key?.k
  ) {
    throw new Error("attachment-encryption-failed");
  }
  return {
    data: encrypted.data,
    info: {
      key: {
        alg: encrypted.info.key.alg,
        key_ops: encrypted.info.key.key_ops,
        kty: encrypted.info.key.kty,
        k: encrypted.info.key.k,
        ext: encrypted.info.key.ext,
      },
      iv: encrypted.info.iv,
      hashes: { sha256: encrypted.info.hashes.sha256 },
      v: encrypted.info.v,
    },
  };
}

export async function decryptAttachmentPayload(
  encrypted: ArrayBuffer,
  info: MatrixEncryptedFile,
): Promise<ArrayBuffer> {
  const { decryptAttachment } = await import("matrix-encrypt-attachment");
  return decryptAttachment(encrypted, {
    key: {
      alg: info.key.alg,
      key_ops: [...info.key.key_ops],
      kty: info.key.kty,
      k: info.key.k,
      ext: info.key.ext,
    },
    iv: info.iv,
    hashes: { sha256: info.hashes.sha256 },
    v: info.v,
  });
}
