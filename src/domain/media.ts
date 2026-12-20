export const DEFAULT_MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

const BLOCKED_INLINE_TYPES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript",
]);

const INLINE_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const INLINE_AUDIO_TYPES = new Set(["audio/aac", "audio/flac", "audio/mp4", "audio/mpeg",
  "audio/ogg", "audio/wav", "audio/webm", "audio/x-wav"]);
const INLINE_VIDEO_TYPES = new Set(["video/mp4", "video/ogg", "video/webm"]);

export type AttachmentKind = "file" | "image" | "audio" | "video";

export interface MatrixEncryptedFile {
  readonly url: string;
  readonly key: {
    readonly alg: string;
    readonly key_ops: readonly string[];
    readonly kty: string;
    readonly k: string;
    readonly ext: boolean;
  };
  readonly iv: string;
  readonly hashes: Readonly<Record<string, string>>;
  readonly v: string;
}

export interface TimelineAttachment {
  readonly kind: AttachmentKind;
  readonly name: string;
  readonly mimeType: string;
  readonly size?: number;
  readonly width?: number;
  readonly height?: number;
  /** Present only for unencrypted media. */
  readonly mxcUrl?: string;
  /** Present only for encrypted media. Its key stays inside the encrypted event. */
  readonly encryptedFile?: MatrixEncryptedFile;
  /**
   * Event-level provenance used to distinguish legitimate media sent before a
   * room enabled encryption from a clear-media downgrade after encryption.
   */
  readonly encryptionProvenance?:
    | "encrypted-event"
    | "pre-encryption-event"
    | "unexpected-clear-event"
    | "unencrypted-room";
}

export type AttachmentValidationResult =
  | {
      readonly ok: true;
      readonly name: string;
      readonly mimeType: string;
      readonly kind: AttachmentKind;
      readonly size: number;
    }
  | {
      readonly ok: false;
      readonly reason: "empty" | "too-large" | "unsafe-type";
      readonly message: string;
    };

export function sanitizeAttachmentName(value: string): string {
  const leaf = value
    .normalize("NFKC")
    .replace(/\\/g, "/")
    .split("/")
    .at(-1)
    ?.replace(/[\u0000-\u001f\u007f]/gu, "")
    .replace(/^\.+/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!leaf) return "attachment";
  if (leaf.length <= 180) return leaf;
  const dot = leaf.lastIndexOf(".");
  const extension = dot > 0 && leaf.length - dot <= 16 ? leaf.slice(dot) : "";
  return `${leaf.slice(0, 180 - extension.length).trim()}${extension}`;
}

export function normalizeMimeType(value: string | undefined): string {
  const normalized = value?.split(";", 1)[0]?.trim().toLocaleLowerCase();
  return normalized && /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/u.test(normalized)
    ? normalized
    : "application/octet-stream";
}

export function isSafeInlineImage(mimeType: string): boolean {
  return INLINE_IMAGE_TYPES.has(normalizeMimeType(mimeType));
}

export function inlineAttachmentKind(mimeType: string): AttachmentKind {
  const type = normalizeMimeType(mimeType);
  if (INLINE_IMAGE_TYPES.has(type)) return "image";
  if (INLINE_AUDIO_TYPES.has(type)) return "audio";
  if (INLINE_VIDEO_TYPES.has(type)) return "video";
  return "file";
}

export function validateAttachment(
  file: Pick<File, "name" | "size" | "type">,
  maxBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
): AttachmentValidationResult {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      reason: "empty",
      message: "Choose a file that contains data.",
    };
  }
  if (file.size > maxBytes) {
    return {
      ok: false,
      reason: "too-large",
      message: `Choose a file smaller than ${formatFileSize(maxBytes)}.`,
    };
  }
  const mimeType = normalizeMimeType(file.type);
  if (BLOCKED_INLINE_TYPES.has(mimeType)) {
    return {
      ok: false,
      reason: "unsafe-type",
      message: "This file type can contain active content and cannot be shared safely.",
    };
  }
  return {
    ok: true,
    name: sanitizeAttachmentName(file.name),
    mimeType,
    kind: inlineAttachmentKind(mimeType),
    size: file.size,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"] as const;
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

export function isMatrixContentUri(value: string | undefined): value is string {
  if (!value || !value.startsWith("mxc://")) return false;
  const rest = value.slice("mxc://".length);
  const separator = rest.indexOf("/");
  return separator > 0 && separator < rest.length - 1 && !/[\s?#]/u.test(rest);
}

export function isUsableEncryptedFile(
  value: MatrixEncryptedFile | undefined,
): value is MatrixEncryptedFile {
  return Boolean(
    value &&
      value.v === "v2" &&
      isMatrixContentUri(value.url) &&
      value.key?.alg === "A256CTR" &&
      value.key?.kty === "oct" &&
      value.key?.ext === true &&
      typeof value.key.k === "string" &&
      value.key.k.length > 0 &&
      typeof value.iv === "string" &&
      value.iv.length > 0 &&
      typeof value.hashes?.sha256 === "string" &&
      value.hashes.sha256.length > 0,
  );
}
