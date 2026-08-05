import { normalizeBlockedUserIds } from "../domain/blocked-users";
import type { AppSession } from "../domain/models";

/**
 * Fetches the tiny account-wide ignore list before the much heavier Matrix
 * crypto/session startup. This lets Delima render its cached shell quickly
 * without briefly exposing content blocked from another Matrix client.
 */
export async function fetchMatrixIgnoredUserIds(
  session: AppSession,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  const controller = new AbortController();
  const abortFromCaller = (): void => controller.abort(signal?.reason);
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = setTimeout(() => controller.abort(), 2_000);
  const baseUrl = session.serverUrl.replace(/\/+$/u, "");
  const endpoint = new URL(
    `${baseUrl}/_matrix/client/v3/user/${encodeURIComponent(session.userId)}` +
      `/account_data/${encodeURIComponent("m.ignored_user_list")}`,
  );
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${session.accessToken}`,
      },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (response.status === 404) return [];
    if (!response.ok) {
      throw new Error("Matrix account privacy data is temporarily unavailable.");
    }
    const content: unknown = await response.json();
    const ignoredUsers =
      content && typeof content === "object"
        ? (content as { readonly ignored_users?: unknown }).ignored_users
        : undefined;
    return [
      ...normalizeBlockedUserIds(
        ignoredUsers && typeof ignoredUsers === "object"
          ? Object.keys(ignoredUsers)
          : [],
      ),
    ].sort();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}
