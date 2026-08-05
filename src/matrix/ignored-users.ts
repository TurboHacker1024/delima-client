import { normalizeBlockedUserIds } from "../domain/blocked-users";
import type { MatrixSdkClient } from "./sdk-types";

const IGNORED_USER_LIST = "m.ignored_user_list";
const clientOverrides = new WeakMap<MatrixSdkClient, ReadonlySet<string>>();

/**
 * Keeps every Matrix projection on the same privacy boundary while an
 * account-data write is in flight. matrix-js-sdk does not guarantee that its
 * account-data cache changes before setIgnoredUsers() resolves.
 */
export function setIgnoredUserIdsForClient(
  client: MatrixSdkClient,
  userIds: Iterable<string> | null,
): void {
  if (userIds === null) {
    clientOverrides.delete(client);
    return;
  }
  clientOverrides.set(client, normalizeBlockedUserIds(userIds));
}

export function ignoredUserIdsForClient(
  client: MatrixSdkClient,
): ReadonlySet<string> {
  const override = clientOverrides.get(client);
  if (override) return override;
  return serverIgnoredUserIdsForClient(client);
}

/** Reads the SDK/account-data value even when Delima has a local in-flight override. */
export function serverIgnoredUserIdsForClient(
  client: MatrixSdkClient,
): ReadonlySet<string> {
  try {
    const fromSdk = client.getIgnoredUsers?.();
    if (fromSdk) return normalizeBlockedUserIds(fromSdk);
  } catch {
    // Fall back to the account-data event below for older SDK facades.
  }
  try {
    const content = client.getAccountData?.(IGNORED_USER_LIST)?.getContent();
    const ignoredUsers = content?.ignored_users;
    return normalizeBlockedUserIds(
      ignoredUsers && typeof ignoredUsers === "object"
        ? Object.keys(ignoredUsers)
        : [],
    );
  } catch {
    return new Set();
  }
}

export function isIgnoredUser(
  client: MatrixSdkClient,
  userId: string | null | undefined,
): boolean {
  return Boolean(userId && ignoredUserIdsForClient(client).has(userId));
}

export function isIgnoredUserListEvent(type: string | undefined): boolean {
  return type === IGNORED_USER_LIST;
}
