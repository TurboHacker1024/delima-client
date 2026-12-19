import type { AppSession } from "../domain/models";
import { requireServerUrl } from "../domain/server-url";
import { MatrixGatewayError, mapLoginError } from "./errors";
import type { MatrixClientFactory, MatrixClientHandle } from "./sdk-types";
import type {
  MatrixSession,
  PasswordLoginRequest,
  TokenLoginRequest,
} from "./types";

export function opaqueSessionId(baseUrl: string, userId: string, deviceId: string): string {
  let hash = 5381;
  const input = `${baseUrl}\u0000${userId}\u0000${deviceId}`;
  for (let index = 0; index < input.length; index += 1) {
    hash = (Math.imul(hash, 33) ^ input.charCodeAt(index)) >>> 0;
  }
  return `matrix:${hash.toString(36)}`;
}

function isCompleteSession(
  session: AppSession | MatrixSession,
): session is MatrixSession {
  return Boolean(
    session.serverUrl &&
      session.userId &&
      session.deviceId &&
      session.accessToken,
  );
}

/** Performs password authentication without retaining the supplied password. */
export async function requestPasswordSession(
  factory: MatrixClientFactory,
  request: PasswordLoginRequest,
  now: () => number,
): Promise<MatrixSession> {
  let baseUrl: string;
  try {
    baseUrl = requireServerUrl(request.serverAddress);
  } catch (error) {
    throw mapLoginError(error);
  }
  if (!request.username.trim() || !request.password) {
    throw new MatrixGatewayError(
      "invalid-credentials",
      "Enter your account name and password.",
      true,
    );
  }

  let anonymous: MatrixClientHandle | undefined;
  try {
    anonymous = await factory.create({ baseUrl });
    if (!anonymous.client.loginRequest) {
      throw new MatrixGatewayError(
        "unknown",
        "Password sign in is not available.",
        false,
      );
    }
    const response = await anonymous.client.loginRequest({
      type: "m.login.password",
      identifier: {
        type: "m.id.user",
        user: request.username.trim(),
      },
      password: request.password,
      initial_device_display_name: request.deviceName ?? "Delima Web",
    });
    if (!response.access_token || !response.user_id || !response.device_id) {
      throw new MatrixGatewayError(
        "invalid-session",
        "The server returned an incomplete session. Try again.",
        true,
      );
    }
    const createdAt = now();
    return {
      id: opaqueSessionId(baseUrl, response.user_id, response.device_id),
      serverUrl: baseUrl,
      userId: response.user_id,
      deviceId: response.device_id,
      accessToken: response.access_token,
      ...(response.expires_in_ms !== undefined
        ? { expiresAt: createdAt + response.expires_in_ms }
        : {}),
      createdAt,
      lastUsedAt: createdAt,
    };
  } catch (error) {
    throw mapLoginError(error);
  } finally {
    anonymous?.client.stopClient();
  }
}

/** Exchanges a single-use SSO login token without retaining it. */
export async function requestTokenSession(
  factory: MatrixClientFactory,
  request: TokenLoginRequest,
  now: () => number,
): Promise<MatrixSession> {
  let baseUrl: string;
  try {
    baseUrl = requireServerUrl(request.serverAddress);
  } catch (error) {
    throw mapLoginError(error);
  }
  if (!request.loginToken.trim()) {
    throw new MatrixGatewayError(
      "invalid-credentials",
      "The single sign-on response did not include a valid login token.",
      false,
    );
  }

  let anonymous: MatrixClientHandle | undefined;
  try {
    anonymous = await factory.create({ baseUrl });
    if (!anonymous.client.loginRequest) {
      throw new MatrixGatewayError(
        "unknown",
        "Single sign-on is not available in this environment.",
        false,
      );
    }
    const response = await anonymous.client.loginRequest({
      type: "m.login.token",
      token: request.loginToken,
      initial_device_display_name: request.deviceName ?? "Delima Web",
    });
    if (!response.access_token || !response.user_id || !response.device_id) {
      throw new MatrixGatewayError(
        "invalid-session",
        "The server returned an incomplete session. Try signing in again.",
        true,
      );
    }
    const createdAt = now();
    return {
      id: opaqueSessionId(baseUrl, response.user_id, response.device_id),
      serverUrl: baseUrl,
      userId: response.user_id,
      deviceId: response.device_id,
      accessToken: response.access_token,
      ...(response.expires_in_ms !== undefined
        ? { expiresAt: createdAt + response.expires_in_ms }
        : {}),
      createdAt,
      lastUsedAt: createdAt,
    };
  } catch (error) {
    const mapped = mapLoginError(error);
    if (mapped.code === "invalid-credentials") {
      throw new MatrixGatewayError(
        "invalid-credentials",
        "Single sign-on was not accepted. Start the sign-in process again.",
        true,
        mapped.httpStatus,
        mapped.technicalCode,
      );
    }
    throw mapped;
  } finally {
    anonymous?.client.stopClient();
  }
}

/** Validates and normalizes locally saved session fields before any SDK call. */
export function prepareRestoredSession(
  session: AppSession | MatrixSession,
  now: () => number,
): MatrixSession {
  if (!isCompleteSession(session)) {
    throw new MatrixGatewayError(
      "invalid-session",
      "The saved session is incomplete. Sign in again.",
      false,
    );
  }
  if (!session.oauth && session.expiresAt !== undefined && session.expiresAt <= now()) {
    throw new MatrixGatewayError(
      "session-expired",
      "Your session has expired. Sign in again.",
      false,
    );
  }

  let serverUrl: string;
  try {
    serverUrl = requireServerUrl(session.serverUrl);
  } catch {
    throw new MatrixGatewayError(
      "invalid-session",
      "The saved server address is not valid. Sign in again.",
      false,
    );
  }
  return { ...session, serverUrl, lastUsedAt: now() };
}
