import { describe, expect, it, vi } from "vitest";
import { EphemeralSecretStorageBroker } from "@/src/matrix/secret-storage-broker";

const recoveryKeyInfo = {
  algorithm: "m.secret_storage.v1.aes-hmac-sha2",
  iv: "test-iv",
  mac: "valid-mac",
};

const passphraseKeyInfo = {
  algorithm: "m.secret_storage.v1.aes-hmac-sha2",
  iv: "test-iv",
  mac: "valid-mac",
  passphrase: {
    algorithm: "m.pbkdf2",
    salt: "salty",
    iterations: 500_000,
    bits: 256,
  },
};

const calculateMatchingKeyCheck = async () => ({ mac: "valid-mac" });

describe("EphemeralSecretStorageBroker", () => {
  it("exposes no key outside a callback-scoped operation", async () => {
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array([1, 2, 3])),
      vi.fn(async () => new Uint8Array([4, 5, 6])),
      calculateMatchingKeyCheck,
    );

    await expect(
      broker.callbacks.getSecretStorageKey(
        { keys: { key: recoveryKeyInfo } },
        "cross_signing.master",
      ),
    ).resolves.toBeNull();
  });

  it("decodes a recovery key once, returns defensive copies, and zeroes it", async () => {
    const decoded = new Uint8Array(32).fill(11);
    const decode = vi.fn(() => decoded);
    const broker = new EphemeralSecretStorageBroker(
      decode,
      vi.fn(async () => new Uint8Array([4, 5, 6])),
      calculateMatchingKeyCheck,
    );
    let first: Uint8Array<ArrayBuffer> | undefined;
    let second: Uint8Array<ArrayBuffer> | undefined;

    await broker.withCredential("recovery-key", "private recovery key", async () => {
      first = (
        await broker.callbacks.getSecretStorageKey(
          { keys: { key1: recoveryKeyInfo } },
          "secret-one",
        )
      )?.[1];
      second = (
        await broker.callbacks.getSecretStorageKey(
          { keys: { key1: recoveryKeyInfo } },
          "secret-two",
        )
      )?.[1];
      first![0] = 99;
      expect(second).toEqual(new Uint8Array(32).fill(11));
    });

    expect(decode).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledWith("private recovery key");
    expect(decoded).toEqual(new Uint8Array(32));
    await expect(
      broker.callbacks.getSecretStorageKey(
        { keys: { key1: recoveryKeyInfo } },
        "after-operation",
      ),
    ).resolves.toBeNull();
  });

  it("derives passphrase keys from server parameters once and zeroes the result", async () => {
    const derived = new Uint8Array(32).fill(7);
    const derive = vi.fn(async () => derived);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array([1])),
      derive,
      calculateMatchingKeyCheck,
    );

    await broker.withCredential("passphrase", "correct horse", async () => {
      await broker.callbacks.getSecretStorageKey(
        { keys: { key2: passphraseKeyInfo } },
        "first",
      );
      await broker.callbacks.getSecretStorageKey(
        { keys: { key2: passphraseKeyInfo } },
        "second",
      );
    });

    expect(derive).toHaveBeenCalledTimes(1);
    expect(derive).toHaveBeenCalledWith(
      "correct horse",
      "salty",
      500_000,
      256,
    );
    expect(derived).toEqual(new Uint8Array(32));
  });

  it("selects a compatible secret-storage key when multiple keys are offered", async () => {
    const decoded = new Uint8Array(32).fill(3);
    const decode = vi.fn(() => decoded);
    const broker = new EphemeralSecretStorageBroker(
      decode,
      vi.fn(async () => new Uint8Array(32)),
      calculateMatchingKeyCheck,
    );

    await broker.withCredential("recovery-key", "  recovery key  ", async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        {
          keys: {
            unsupported: {
              algorithm: "m.secret_storage.v0.unsupported",
            },
            compatible: recoveryKeyInfo,
          },
        },
        "cross_signing.master",
      );

      expect(selected?.[0]).toBe("compatible");
      expect(selected?.[1]).toEqual(new Uint8Array(32).fill(3));
    });

    expect(decode).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledWith("recovery key");
    expect(decoded).toEqual(new Uint8Array(32));
  });

  it("supports one legacy SSSS key without optional iv/mac metadata", async () => {
    const decoded = new Uint8Array(32).fill(6);
    const calculate = vi.fn(calculateMatchingKeyCheck);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => decoded),
      vi.fn(async () => new Uint8Array(32)),
      calculate,
    );

    await broker.withCredential("recovery-key", "legacy key", async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        {
          keys: {
            legacy: { algorithm: "m.secret_storage.v1.aes-hmac-sha2" },
          },
        },
        "m.cross_signing.master",
      );
      expect(selected?.[0]).toBe("legacy");
      expect(selected?.[1]).toEqual(new Uint8Array(32).fill(6));
    });

    expect(calculate).not.toHaveBeenCalled();
    expect(decoded).toEqual(new Uint8Array(32));
  });

  it("uses an explicit default key for ambiguous legacy SSSS rotations", async () => {
    const decoded = new Uint8Array(32).fill(4);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => decoded),
      vi.fn(async () => new Uint8Array(32)),
      vi.fn(calculateMatchingKeyCheck),
    );
    const keys = {
      old: { algorithm: "m.secret_storage.v1.aes-hmac-sha2" },
      current: { algorithm: "m.secret_storage.v1.aes-hmac-sha2" },
    };

    await expect(
      broker.withCredential("recovery-key", "legacy key", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys },
          "m.cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });

    await broker.withCredential(
      "recovery-key",
      "legacy key",
      async () => {
        const selected = await broker.callbacks.getSecretStorageKey(
          { keys },
          "m.cross_signing.master",
        );
        expect(selected?.[0]).toBe("current");
      },
      "current",
    );
    expect(decoded).toEqual(new Uint8Array(32));
  });

  it("rejects partial legacy key-check metadata", async () => {
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      vi.fn(async () => new Uint8Array(32)),
      vi.fn(calculateMatchingKeyCheck),
    );

    await expect(
      broker.withCredential("recovery-key", "legacy key", async () =>
        broker.callbacks.getSecretStorageKey(
          {
            keys: {
              malformed: {
                algorithm: "m.secret_storage.v1.aes-hmac-sha2",
                mac: "cannot-be-checked-without-an-iv",
              },
            },
          },
          "m.cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });
  });

  it("skips incompatible passphrase metadata when a later offered key is usable", async () => {
    const derived = new Uint8Array(32).fill(5);
    const derive = vi.fn(async () => derived);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      derive,
      calculateMatchingKeyCheck,
    );

    await broker.withCredential("passphrase", "account passphrase", async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        {
          keys: {
            incompatible: {
              algorithm: "m.secret_storage.v1.aes-hmac-sha2",
              passphrase: {
                algorithm: "m.unsupported",
                salt: "ignored",
                iterations: 1,
                bits: 256,
              },
            },
            compatible: passphraseKeyInfo,
          },
        },
        "m.megolm_backup.v1",
      );

      expect(selected?.[0]).toBe("compatible");
      expect(selected?.[1]).toEqual(new Uint8Array(32).fill(5));
    });

    expect(derive).toHaveBeenCalledWith(
      "account passphrase",
      "salty",
      500_000,
      256,
    );
    expect(derived).toEqual(new Uint8Array(32));
  });

  it.each([
    {
      label: "secret-storage algorithm",
      keyInfo: { algorithm: "m.secret_storage.v0.unsupported" },
    },
    {
      label: "PBKDF algorithm",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.unsupported",
          salt: "salty",
          iterations: 1,
          bits: 256,
        },
      },
    },
    {
      label: "empty salt",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "",
          iterations: 1,
          bits: 256,
        },
      },
    },
    {
      label: "oversized salt",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "x".repeat(1_025),
          iterations: 1,
          bits: 256,
        },
      },
    },
    {
      label: "zero iterations",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "salty",
          iterations: 0,
          bits: 256,
        },
      },
    },
    {
      label: "excessive iterations",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "salty",
          iterations: 10_000_001,
          bits: 256,
        },
      },
    },
    {
      label: "fractional iterations",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "salty",
          iterations: 1.5,
          bits: 256,
        },
      },
    },
    {
      label: "non-256-bit output",
      keyInfo: {
        ...recoveryKeyInfo,
        passphrase: {
          algorithm: "m.pbkdf2",
          salt: "salty",
          iterations: 1,
          bits: 128,
        },
      },
    },
  ])("rejects invalid $label metadata before deriving", async ({ keyInfo }) => {
    const derive = vi.fn(async () => new Uint8Array(32));
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      derive,
      calculateMatchingKeyCheck,
    );

    await expect(
      broker.withCredential("passphrase", "secret", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys: { candidate: keyInfo } },
          "cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });
    expect(derive).not.toHaveBeenCalled();
  });

  it.each([
    { label: "minimum", iterations: 1, salt: "x" },
    {
      label: "maximum",
      iterations: 10_000_000,
      salt: "x".repeat(1_024),
    },
  ])(
    "accepts the $label safe PBKDF bounds",
    async ({ iterations, salt }) => {
      const derived = new Uint8Array(32).fill(6);
      const derive = vi.fn(async () => derived);
      const broker = new EphemeralSecretStorageBroker(
        vi.fn(() => new Uint8Array(32)),
        derive,
        calculateMatchingKeyCheck,
      );

      await broker.withCredential("passphrase", "secret", async () => {
        const result = await broker.callbacks.getSecretStorageKey(
          {
            keys: {
              candidate: {
                ...recoveryKeyInfo,
                passphrase: {
                  algorithm: "m.pbkdf2",
                  salt,
                  iterations,
                  bits: 256,
                },
              },
            },
          },
          "cross_signing.master",
        );
        expect(result?.[1]).toHaveLength(32);
      });

      expect(derive).toHaveBeenCalledWith(
        "secret",
        salt,
        iterations,
        256,
      );
      expect(derived).toEqual(new Uint8Array(32));
    },
  );

  it("rejects and zeroes a decoded recovery key that is not 32 bytes", async () => {
    const decoded = new Uint8Array(31).fill(8);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => decoded),
      vi.fn(async () => new Uint8Array(32)),
      calculateMatchingKeyCheck,
    );

    await expect(
      broker.withCredential("recovery-key", "secret", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys: { key: recoveryKeyInfo } },
          "cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });
    expect(decoded).toEqual(new Uint8Array(31));
  });

  it("rejects and zeroes a derived passphrase key that is not 32 bytes", async () => {
    const derived = new Uint8Array(33).fill(9);
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      vi.fn(async () => derived),
      calculateMatchingKeyCheck,
    );

    await expect(
      broker.withCredential("passphrase", "secret", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys: { key: passphraseKeyInfo } },
          "cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });
    expect(derived).toEqual(new Uint8Array(33));
  });

  it("does not report cryptographic failures as an incorrect passphrase", async () => {
    const derived = new Uint8Array(32).fill(7);
    const failure = new Error("key check unavailable");
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      vi.fn().mockRejectedValueOnce(new Error("derivation unavailable")).mockResolvedValue(derived),
      vi.fn().mockRejectedValue(failure),
    );
    const check = () => broker.withCredential("passphrase", "correct", () =>
      broker.callbacks.getSecretStorageKey({ keys: { key: passphraseKeyInfo } }, "secret"));
    await expect(check()).rejects.toThrow("derivation unavailable");
    await expect(check()).rejects.toBe(failure);
    expect(derived).toEqual(new Uint8Array(32));
  });

  it("rejects invalid passphrase metadata and releases the active credential", async () => {
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array([1])),
      vi.fn(async () => new Uint8Array([2])),
      calculateMatchingKeyCheck,
    );

    const error = await broker
      .withCredential("passphrase", "secret", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys: { key: { passphrase: { iterations: 10 } } } },
          "secret",
        ),
      )
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "InvalidRecoveryKeyError" });

    await expect(
      broker.withCredential("recovery-key", "next", async () => "available"),
    ).resolves.toBe("available");
  });

  it("isolates raw keys and refuses overlapping secret-storage operations", async () => {
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array([1])),
      vi.fn(async () => new Uint8Array([2])),
      calculateMatchingKeyCheck,
    );
    const original = new Uint8Array(32).fill(3);

    await broker.withRawKey(original, async () => {
      await expect(
        broker.withCredential("recovery-key", "nested", async () => undefined),
      ).rejects.toThrow("secret-storage-operation-active");

      const raw = await broker.callbacks.getSecretStorageKey(
        { keys: { key: recoveryKeyInfo } },
        "secret",
      );
      expect(raw?.[1]).toEqual(original);

      const cachedBySdk = new Uint8Array(32).fill(8);
      broker.callbacks.cacheSecretStorageKey("key", recoveryKeyInfo, cachedBySdk);
      const cached = await broker.callbacks.getSecretStorageKey(
        { keys: { key: recoveryKeyInfo } },
        "secret",
      );
      expect(cached?.[1]).toEqual(cachedBySdk);
      expect(cachedBySdk).toEqual(new Uint8Array(32).fill(8));
    });

    expect(original).toEqual(new Uint8Array(32).fill(3));
  });

  it("selects the rotated recovery key whose iv/mac check matches", async () => {
    const decoded = new Uint8Array(32).fill(9);
    const calculate = vi.fn(async (key: Uint8Array<ArrayBuffer>, iv?: string) => ({
      mac: `${iv}:${key[0]}`,
    }));
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => decoded),
      vi.fn(async () => new Uint8Array(32)),
      calculate,
    );

    await broker.withCredential("recovery-key", "rotated key", async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        {
          keys: {
            old: { ...recoveryKeyInfo, iv: "old-iv", mac: "old-iv:4" },
            current: {
              ...recoveryKeyInfo,
              iv: "current-iv",
              mac: "current-iv:9=",
            },
          },
        },
        "m.cross_signing.master",
      );

      expect(selected?.[0]).toBe("current");
      expect(selected?.[1]).toEqual(new Uint8Array(32).fill(9));
    });

    expect(calculate).toHaveBeenCalledTimes(2);
    expect(decoded).toEqual(new Uint8Array(32));
  });

  it("zeroes rejected passphrase candidates before selecting a rotated key", async () => {
    const rejected = new Uint8Array(32).fill(5);
    const accepted = new Uint8Array(32).fill(8);
    const derive = vi.fn(async (_secret: string, salt: string) =>
      salt === "old-salt" ? rejected : accepted,
    );
    const calculate = vi.fn(async (key: Uint8Array<ArrayBuffer>, iv?: string) => ({
      mac: `${iv}:${key[0]}`,
    }));
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      derive,
      calculate,
    );

    await broker.withCredential("passphrase", "new passphrase", async () => {
      const selected = await broker.callbacks.getSecretStorageKey(
        {
          keys: {
            old: {
              ...passphraseKeyInfo,
              iv: "old-iv",
              mac: "old-iv:2",
              passphrase: {
                ...passphraseKeyInfo.passphrase,
                salt: "old-salt",
              },
            },
            current: {
              ...passphraseKeyInfo,
              iv: "current-iv",
              mac: "current-iv:8",
              passphrase: {
                ...passphraseKeyInfo.passphrase,
                salt: "current-salt",
              },
            },
          },
        },
        "m.megolm_backup.v1",
      );

      expect(selected?.[0]).toBe("current");
      expect(rejected).toEqual(new Uint8Array(32));
      expect(accepted).toEqual(new Uint8Array(32).fill(8));
    });

    expect(derive).toHaveBeenCalledTimes(2);
    expect(accepted).toEqual(new Uint8Array(32));
  });

  it("bounds offered key checks and zeroes a rejected recovery key", async () => {
    const decoded = new Uint8Array(32).fill(7);
    const calculate = vi.fn(async (key: Uint8Array<ArrayBuffer>, iv?: string) => ({
      mac: `${iv}:${key[0]}`,
    }));
    const broker = new EphemeralSecretStorageBroker(
      vi.fn(() => decoded),
      vi.fn(async () => new Uint8Array(32)),
      calculate,
    );
    const keys = Object.fromEntries(
      Array.from({ length: 9 }, (_, index) => [
        `key-${index}`,
        {
          ...recoveryKeyInfo,
          iv: `iv-${index}`,
          mac: index === 8 ? `iv-${index}:7` : `iv-${index}:1`,
        },
      ]),
    );

    await expect(
      broker.withCredential("recovery-key", "credential", async () =>
        broker.callbacks.getSecretStorageKey(
          { keys },
          "m.cross_signing.master",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });

    expect(calculate).toHaveBeenCalledTimes(8);
    expect(decoded).toEqual(new Uint8Array(32));
  });

  it("distinguishes malformed recovery keys from cryptographic failures", async () => {
    const throwingDecoder = new EphemeralSecretStorageBroker(
      vi.fn(() => {
        throw new Error("decoder internals");
      }),
      vi.fn(async () => new Uint8Array(32)),
      calculateMatchingKeyCheck,
    );
    await expect(
      throwingDecoder.withCredential("recovery-key", "bad", async () =>
        throwingDecoder.callbacks.getSecretStorageKey(
          { keys: { key: recoveryKeyInfo } },
          "secret",
        ),
      ),
    ).rejects.toMatchObject({ name: "InvalidRecoveryKeyError" });

    const throwingDerivation = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      vi.fn(async () => {
        throw new Error("derivation internals");
      }),
      calculateMatchingKeyCheck,
    );
    await expect(
      throwingDerivation.withCredential("passphrase", "bad", async () =>
        throwingDerivation.callbacks.getSecretStorageKey(
          { keys: { key: passphraseKeyInfo } },
          "secret",
        ),
      ),
    ).rejects.toThrow("derivation internals");

    const derived = new Uint8Array(32).fill(4);
    const throwingKeyCheck = new EphemeralSecretStorageBroker(
      vi.fn(() => new Uint8Array(32)),
      vi.fn(async () => derived),
      vi.fn(async () => {
        throw new Error("key-check internals");
      }),
    );
    await expect(
      throwingKeyCheck.withCredential("passphrase", "bad", async () =>
        throwingKeyCheck.callbacks.getSecretStorageKey(
          { keys: { key: passphraseKeyInfo } },
          "secret",
        ),
      ),
    ).rejects.toThrow("key-check internals");
    expect(derived).toEqual(new Uint8Array(32));
  });
});
