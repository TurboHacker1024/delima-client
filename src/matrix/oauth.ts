import { isLoopbackHostname, requireServerUrl } from "../domain/server-url";
import type { OAuthSession } from "../domain/models";
import { opaqueSessionId } from "./authentication";
import { MatrixGatewayError } from "./errors";
import type { MatrixSession } from "./types";
import type { AccessTokens } from "matrix-js-sdk";
import type { OidcClientSettings } from "oidc-client-ts";

const pendingKey = "delima:oauth:pending";
const attemptLifetimeMs = 15 * 60_000;

interface PendingLogin {
  readonly state: string;
  readonly serverUrl: string;
  readonly deviceId: string;
  readonly createdAt: number;
  readonly mode: "fragment" | "query";
  readonly authorizationEndpoint: string;
  readonly oauth: Omit<OAuthSession, "refreshToken">;
}

async function authorizationClient(
  oauth: PendingLogin["oauth"],
  authorizationEndpoint: string,
  mode: PendingLogin["mode"],
  deviceId: string,
) {
  const { OidcClient, WebStorageStateStore } = await import("oidc-client-ts");
  const settings: OidcClientSettings = {
    authority: oauth.issuer,
    client_id: oauth.clientId,
    redirect_uri: oauth.redirectUri,
    response_mode: mode,
    response_type: "code",
    scope: `urn:matrix:client:api:* urn:matrix:client:device:${deviceId}`,
    metadata: {
      issuer: oauth.issuer,
      authorization_endpoint: authorizationEndpoint,
      token_endpoint: oauth.tokenEndpoint,
      revocation_endpoint: oauth.revocationEndpoint,
    },
    stateStore: new WebStorageStateStore({ prefix: "delima:oauth:state:", store: sessionStorage }),
  };
  return new OidcClient(settings);
}

function secureUrl(value: string): URL {
  const url = new URL(value);
  const loopback = url.protocol === "http:" && isLoopbackHostname(url.hostname);
  if ((url.protocol !== "https:" && !loopback) || url.username || url.password || url.hash) {
    throw new Error("Unsafe OAuth URL");
  }
  return url;
}

export async function startMatrixOAuth(serverAddress: string, nativeRedirectUri?: string): Promise<string> {
  const serverUrl = requireServerUrl(serverAddress);
  const redirectUri = secureUrl(nativeRedirectUri ?? window.location.origin + window.location.pathname).href;
  const { OfficialMatrixClientFactory } = await import("./factory");
  const factory = new OfficialMatrixClientFactory();
  const handle = await factory.create({ baseUrl: serverUrl });
  try {
    const metadata = await handle.client.getAuthMetadata?.();
    if (!metadata?.registration_endpoint) throw new Error("No OAuth client registration endpoint");
    for (const endpoint of [
      metadata.issuer, metadata.authorization_endpoint, metadata.token_endpoint,
      metadata.registration_endpoint, metadata.revocation_endpoint,
    ]) secureUrl(endpoint);
    const accountManagementUrl = metadata.account_management_uri
      ? secureUrl(metadata.account_management_uri).href : undefined;
    const { registerOidcClient } = await import("matrix-js-sdk");
    const clientId = await registerOidcClient(metadata, {
      applicationType: nativeRedirectUri ? "native" : "web",
      clientName: "Delima",
      clientUri: nativeRedirectUri ? "https://github.com/jbrgilbrech/delima-client" : window.location.origin + "/",
      redirectUris: [redirectUri],
      contacts: undefined,
      tosUri: undefined,
      policyUri: undefined,
    });
    const mode = !nativeRedirectUri && metadata.response_modes_supported?.includes("fragment") ? "fragment" : "query";
    const oauth = { issuer: metadata.issuer, clientId, redirectUri,
      tokenEndpoint: metadata.token_endpoint, revocationEndpoint: metadata.revocation_endpoint,
      accountManagementUrl };
    const deviceId = crypto.randomUUID();
    const client = await authorizationClient(oauth, metadata.authorization_endpoint, mode, deviceId);
    const request = await client.createSigninRequest({ skipUserInfo: true });
    const pending: PendingLogin = {
      state: request.state.id, serverUrl, deviceId, createdAt: Date.now(), mode,
      authorizationEndpoint: metadata.authorization_endpoint,
      oauth,
    };
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    return request.url;
  } finally {
    handle.client.stopClient();
  }
}

export function takeMatrixOAuthCallback(url: URL, clearBrowserLocation = true): (() => Promise<MatrixSession>) | undefined {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const isCallback = (params: URLSearchParams) =>
    params.has("state") && (params.has("code") || params.has("error"));
  const mode = isCallback(fragment) ? "fragment" : "query";
  const params = mode === "fragment" ? fragment : url.searchParams;
  if (!isCallback(params)) return undefined;

  const saved = sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const callback = new URL(url);
  const returned = new URLSearchParams(params);
  for (const name of ["code", "state", "iss", "error", "error_description", "error_uri", "session_state"]) {
    params.delete(name);
  }
  if (mode === "fragment") url.hash = params.toString();
  if (clearBrowserLocation) history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);

  return async () => {
    const pending = saved ? JSON.parse(saved) as PendingLogin : undefined;
    const issuer = returned.get("iss");
    if (!pending || returned.get("state") !== pending.state || mode !== pending.mode ||
        Date.now() - pending.createdAt > attemptLifetimeMs ||
        (issuer && issuer !== pending.oauth.issuer)) {
      throw new MatrixGatewayError("invalid-session", "The sign-in response could not be verified. Start again from Delima.", true);
    }
    return completeMatrixOAuth(pending, callback.href);
  };
}

async function completeMatrixOAuth(
  pending: PendingLogin,
  callbackUrl: string,
): Promise<MatrixSession> {
  const client = await authorizationClient(pending.oauth, pending.authorizationEndpoint, pending.mode, pending.deviceId);
  const tokens = await client.processSigninResponse(callbackUrl).catch(() => {
    throw new MatrixGatewayError("invalid-credentials", "Sign-in couldn’t be completed. Start again from Delima.", true);
  });
  const { access_token: accessToken, refresh_token: refreshToken } = tokens;
  if (!accessToken || !refreshToken || tokens.token_type?.toLowerCase() !== "bearer") {
    throw new MatrixGatewayError("invalid-session", "The server returned an incomplete sign-in session.", true);
  }
  const { OfficialMatrixClientFactory } = await import("./factory");
  const handle = await new OfficialMatrixClientFactory().create({ baseUrl: pending.serverUrl, accessToken });
  try {
    const identity = await handle.client.whoami?.();
    if (!identity?.user_id || identity.device_id !== pending.deviceId) {
      throw new MatrixGatewayError("invalid-session", "The server returned an unexpected account or device.", true);
    }
    const createdAt = Date.now();
    return {
      id: opaqueSessionId(pending.serverUrl, identity.user_id, pending.deviceId),
      serverUrl: pending.serverUrl,
      userId: identity.user_id,
      deviceId: pending.deviceId,
      accessToken,
      oauth: { ...pending.oauth, refreshToken },
      createdAt,
      lastUsedAt: createdAt,
    };
  } finally {
    handle.client.stopClient();
  }
}

function postOAuth(endpoint: string, fields: Record<string, string>): Promise<Response> {
  return fetch(secureUrl(endpoint), {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams(fields),
  });
}

export async function refreshMatrixOAuth(oauth: OAuthSession, refreshToken: string): Promise<AccessTokens> {
  const startedAt = Date.now();
  const response = await postOAuth(oauth.tokenEndpoint, {
    client_id: oauth.clientId,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      const { TokenRefreshLogoutError } = await import("matrix-js-sdk");
      throw new TokenRefreshLogoutError(new Error("The session can no longer be refreshed."));
    }
    throw new Error("Session refresh failed");
  }
  const body = await response.json();
  if (typeof body?.access_token !== "string" || !body.access_token ||
      typeof body.token_type !== "string" || body.token_type.toLowerCase() !== "bearer") {
    throw new Error("The token response was incomplete");
  }
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : refreshToken,
    ...(typeof body.expires_in === "number" && Number.isFinite(body.expires_in) && body.expires_in > 0
      ? { expiry: new Date(startedAt + body.expires_in * 1000) }
      : {}),
  };
}

export async function revokeMatrixOAuth(oauth: OAuthSession): Promise<void> {
  const response = await postOAuth(oauth.revocationEndpoint, {
    client_id: oauth.clientId,
    token: oauth.refreshToken,
    token_type_hint: "refresh_token",
  });
  if (!response.ok) throw new Error("Session revocation failed");
}
