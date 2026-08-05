export type ServerUrlErrorCode =
  | "empty"
  | "invalid"
  | "unsupported-protocol"
  | "insecure-remote"
  | "credentials-not-allowed";

export type ServerUrlResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly strippedPath: boolean;
      readonly inferredProtocol: boolean;
    }
  | {
      readonly ok: false;
      readonly code: ServerUrlErrorCode;
      readonly message: string;
    };

const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    return true;
  }
  if (normalized === "::1") {
    return true;
  }
  const ipv4 = normalized.split(".");
  return (
    ipv4.length === 4 &&
    ipv4.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255) &&
    Number(ipv4[0]) === 127
  );
}

/**
 * Normalizes a user-entered server address to an origin. HTTPS is inferred for
 * remote hosts; HTTP is inferred only for loopback development servers.
 */
export function normalizeServerUrl(input: string): ServerUrlResult {
  const value = input.trim();
  if (!value) {
    return {
      ok: false,
      code: "empty",
      message: "Enter a server address.",
    };
  }

  // Backslashes are interpreted inconsistently by URL consumers and proxies.
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    return {
      ok: false,
      code: "invalid",
      message: "Enter a valid server address.",
    };
  }

  const hasProtocol = SCHEME_PATTERN.test(value);
  let parsed: URL;
  try {
    parsed = new URL(hasProtocol ? value : `https://${value}`);
  } catch {
    return {
      ok: false,
      code: "invalid",
      message: "Enter a valid server address.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      code: "unsupported-protocol",
      message: "Server addresses must use HTTPS.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: "credentials-not-allowed",
      message: "Do not include account details in the server address.",
    };
  }
  if (!parsed.hostname || parsed.hostname.includes("%")) {
    return {
      ok: false,
      code: "invalid",
      message: "Enter a valid server address.",
    };
  }

  const isLoopback = isLoopbackHostname(parsed.hostname);
  if (parsed.protocol === "http:" && !isLoopback) {
    return {
      ok: false,
      code: "insecure-remote",
      message: "Use HTTPS unless the server is running on this device.",
    };
  }

  let inferredProtocol = !hasProtocol;
  if (!hasProtocol && isLoopback) {
    parsed.protocol = "http:";
  }

  // URL.origin safely retains an explicit port while dropping paths, queries,
  // and fragments that do not belong in a Matrix base URL.
  const strippedPath =
    parsed.pathname !== "/" || Boolean(parsed.search) || Boolean(parsed.hash);
  const url = parsed.origin;
  if (url === "null") {
    return {
      ok: false,
      code: "invalid",
      message: "Enter a valid server address.",
    };
  }

  // Keep this assignment explicit for the returned audit information.
  inferredProtocol = !hasProtocol;
  return { ok: true, url, strippedPath, inferredProtocol };
}

export function requireServerUrl(input: string): string {
  const result = normalizeServerUrl(input);
  if (!result.ok) {
    throw new ServerUrlValidationError(result.code, result.message);
  }
  return result.url;
}

export class ServerUrlValidationError extends Error {
  readonly name = "ServerUrlValidationError";

  constructor(
    readonly code: ServerUrlErrorCode,
    message: string,
  ) {
    super(message);
  }
}
