import type {
  MatrixClientFactory,
  MatrixClientFactoryOptions,
  MatrixClientHandle,
  MatrixPresence,
  MatrixSdkClient,
} from "./sdk-types";
import { EphemeralSecretStorageBroker } from "./secret-storage-broker";
import { refreshMatrixOAuth, revokeMatrixOAuth } from "./oauth";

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

    const { session } = options;
    const oauth = session?.oauth;
    let refreshToken = oauth?.refreshToken;
    let pendingRefresh: ReturnType<typeof refreshMatrixOAuth> | undefined;
    let signingOut = false;
    let syncPresence: MatrixPresence = "offline";
    const homeserver = new URL(options.baseUrl);
    const sdkClient = createClient({
      baseUrl: options.baseUrl,
      // The gateway sets the selected status before sync starts and can update
      // this policy without pinning later polls to a single presence value.
      fetchFn: (resource, init) => {
        if (resource instanceof URL || typeof resource === "string") {
          const url = new URL(resource, homeserver);
          if (url.origin === homeserver.origin && /\/_matrix\/client\/(?:v3|r0)\/sync$/u.test(url.pathname)) {
            url.searchParams.set("set_presence", syncPresence);
            return fetch(url, init);
          }
        }
        return fetch(resource, init);
      },
      timelineSupport: true,
      useAuthorizationHeader: true,
      verificationMethods: ["m.sas.v1", "m.qr_code.show.v1", "m.qr_code.scan.v1", "m.reciprocate.v1"],
      // The broker intentionally accepts a narrower structural description and
      // returns the exact tuple expected by the SDK at runtime.
      cryptoCallbacks: secretStorage.callbacks as never,
      ...(store ? { store } : {}),
      ...(cryptoStore ? { cryptoStore } : {}),
      ...(oauth ? {
        refreshToken: oauth.refreshToken,
        tokenRefreshFunction: async (currentRefreshToken: string) => {
          if (signingOut) throw new Error("Sign-out in progress");
          pendingRefresh = refreshMatrixOAuth(oauth, currentRefreshToken);
          try {
            const tokens = await pendingRefresh;
            refreshToken = tokens.refreshToken ?? currentRefreshToken;
            await session?.onRefresh?.(tokens);
            return tokens;
          } finally {
            pendingRefresh = undefined;
          }
        },
      } : {}),
      ...(options.session
        ? {
            accessToken: options.session.accessToken,
            userId: options.session.userId,
            deviceId: options.session.deviceId,
          }
        : {}),
      ...(options.accessToken ? { accessToken: options.accessToken } : {}),
    });

    if (store) await store.startup();
    return {
      // The structural type deliberately hides all SDK-only methods upstream.
      client: sdkClient as unknown as MatrixSdkClient,
      storageNamespace,
      secretStorage,
      setSyncPresencePolicy: (presence) => { syncPresence = presence; },
      ...(oauth ? {
        revokeOAuth: async () => {
          signingOut = true;
          const tokens = await pendingRefresh?.catch(() => undefined);
          await revokeMatrixOAuth({ ...oauth, refreshToken: tokens?.refreshToken ?? refreshToken ?? oauth.refreshToken });
        },
      } : {}),
    };
  }
}
