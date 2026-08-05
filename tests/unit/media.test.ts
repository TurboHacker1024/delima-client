import { describe, expect, it } from "vitest";
import {
  formatFileSize,
  isMatrixContentUri,
  isSafeInlineImage,
  isUsableEncryptedFile,
  sanitizeAttachmentName,
  validateAttachment,
} from "@/src/domain/media";
import {
  decryptAttachmentPayload,
  encryptAttachmentPayload,
} from "@/src/services/attachment-crypto";

describe("secure media policy", () => {
  it("sanitizes path-like and control-character filenames", () => {
    expect(sanitizeAttachmentName("../../secret\u0000  report.pdf")).toBe(
      "secret report.pdf",
    );
    expect(sanitizeAttachmentName("..." )).toBe("attachment");
  });

  it("rejects active and oversized files while allowing inert images", () => {
    expect(validateAttachment({ name: "x.svg", type: "image/svg+xml", size: 10 })).toMatchObject({
      ok: false,
      reason: "unsafe-type",
    });
    expect(validateAttachment({ name: "huge.zip", type: "application/zip", size: 101 }, 100)).toMatchObject({
      ok: false,
      reason: "too-large",
    });
    expect(validateAttachment({ name: "photo.png", type: "image/png", size: 100 })).toEqual({
      ok: true,
      name: "photo.png",
      mimeType: "image/png",
      kind: "image",
      size: 100,
    });
    expect(isSafeInlineImage("image/svg+xml")).toBe(false);
    expect(formatFileSize(1_572_864)).toBe("1.5 MB");
  });

  it("validates Matrix content and encrypted-file metadata", () => {
    expect(isMatrixContentUri("mxc://example.org/media-id")).toBe(true);
    expect(isMatrixContentUri("https://example.org/media-id")).toBe(false);
    expect(
      isUsableEncryptedFile({
        url: "mxc://example.org/media-id",
        key: { alg: "A256CTR", key_ops: ["encrypt", "decrypt"], kty: "oct", k: "key", ext: true },
        iv: "iv",
        hashes: { sha256: "hash" },
        v: "v2",
      }),
    ).toBe(true);
  });

  it("round-trips encrypted attachment bytes and detects tampering", async () => {
    const plain = new TextEncoder().encode("Delima attachment test").buffer;
    const encrypted = await encryptAttachmentPayload(plain);
    const info = { ...encrypted.info, url: "mxc://example.org/media" };
    const restored = await decryptAttachmentPayload(encrypted.data, info);
    expect(new TextDecoder().decode(restored)).toBe("Delima attachment test");

    const tampered = encrypted.data.slice(0);
    new Uint8Array(tampered)[0] ^= 1;
    await expect(decryptAttachmentPayload(tampered, info)).rejects.toThrow();
  });
});
