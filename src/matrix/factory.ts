import type {
  MatrixClientFactory,
  MatrixClientFactoryOptions,
  MatrixClientHandle,
  MatrixSdkClient,
} from "./sdk-types";
import { EphemeralSecretStorageBroker } from "./secret-storage-broker";

function namespaceHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function matrixStorageNamespace(
  baseUrl: string,
  userId?: string,
  deviceId?: string,
): string {
  return `delima-${namespaceHash(`${baseUrl}\u0000${userId ?? "anonymous"}\u0000${deviceId ?? "none"}`)}`;
}

function browserIndexedDb(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

/** Production factory: this is the only module that constructs SDK clients. */
export class OfficialMatrixClientFactory implements MatrixClientFactory {
  public async create(
    options: MatrixClientFactoryOptions,
  ): Promise<MatrixClientHandle> {
    // Loading the SDK only when a session action occurs keeps it out of the
    // server-rendered application shell and off the critical startup path.
    const [sdk, recoveryKey, keyPassphrase, secretStorageCrypto] =
      await Promise.all([
        import("matrix-js-sdk"),
        import("matrix-js-sdk/lib/crypto-api/recovery-key.js"),
        import("matrix-js-sdk/lib/crypto-api/key-passphrase.js"),
        import("matrix-js-sdk/lib/secret-storage.js"),
      ]);
    const { IndexedDBCryptoStore, IndexedDBStore, createClient } = sdk;
    const secretStorage = new EphemeralSecretStorageBroker(
      recoveryKey.decodeRecoveryKey,
      keyPassphrase.deriveRecoveryKeyFromPassphrase,
      secretStorageCrypto.calculateKeyCheck,
    );
    const storageNamespace = matrixStorageNamespace(
      options.baseUrl,
      options.session?.userId,
      options.session?.deviceId,
    );
    const indexedDB = options.session ? browserIndexedDb() : undefined;
    const store = indexedDB
      ? new IndexedDBStore({
          indexedDB,
          dbName: `${storageNamespace}-sync`,
        })
      : undefined;
    const cryptoStore = indexedDB
      ? new IndexedDBCryptoStore(indexedDB, `${storageNamespace}-legacy-crypto`)
      : undefined;

    const sdkClient = createClient({
      baseUrl: options.baseUrl,
      timelineSupport: true,
      useAuthorizationHeader: true,
      // Delima currently presents SAS only. Advertising QR methods without a QR
      // surface can strand both devices in an unfinishable verification.
      verificationMethods: ["m.sas.v1"],
      // The broker intentionally accepts a narrower structural description and
      // returns the exact tuple expected by the SDK at runtime.
      cryptoCallbacks: secretStorage.callbacks as never,
      ...(store ? { store } : {}),
      ...(cryptoStore ? { cryptoStore } : {}),
      ...(options.session
        ? {
            accessToken: options.session.accessToken,
            userId: options.session.userId,
            deviceId: options.session.deviceId,
          }
        : {}),
    });

    if (store) await store.startup();
    return {
      // The structural type deliberately hides all SDK-only methods upstream.
      client: sdkClient as unknown as MatrixSdkClient,
      storageNamespace,
      secretStorage,
    };
  }
}
