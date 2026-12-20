import { normalizeServerUrl, requireServerUrl } from "../domain/server-url";
import { MatrixGatewayError, mapLoginError } from "./errors";
import { OfficialMatrixClientFactory } from "./factory";
import type { MatrixClientFactory } from "./sdk-types";

export interface MatrixIdentityProvider {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly brand?: string;
}

export interface MatrixLoginDiscovery {
  readonly serverUrl: string;
  readonly identityServerUrl?: string;
  readonly passwordSupported: boolean;
  readonly ssoSupported: boolean;
  readonly oauthSupported?: boolean;
  readonly providers: readonly MatrixIdentityProvider[];
  readonly source: "well-known" | "direct";
  readonly warning?: string;
}

interface WellKnownResponse {
  readonly "m.homeserver"?: { readonly base_url?: unknown };
  readonly "m.identity_server"?: { readonly base_url?: unknown };
}

function domainFromAccountAddress(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith("@")) return undefined;
  const separator = trimmed.indexOf(":", 1);
  if (separator < 2 || separator === trimmed.length - 1) return undefined;
  const domain = trimmed.slice(separator + 1);
  if (/[/\\\s\u0000-\u001f]/u.test(domain)) return undefined;
  return domain;
}

function directServer(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    return requireServerUrl(trimmed);
  } catch {
    return undefined;
  }
}

async function fetchWellKnown(
  domain: string,
  fetcher: typeof fetch,
): Promise<{ config?: WellKnownResponse; warning?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetcher(
      `https://${domain}/.well-known/matrix/client`,
      {
        headers: { Accept: "application/json" },
        redirect: "follow",
        signal: controller.signal,
      },
    );
    if (response.status === 404) return {};
    if (!response.ok) {
      return { warning: "Server discovery was unavailable. Delima used the account domain directly." };
    }
    const text = await response.text();
    if (text.length > 128_000) {
      return { warning: "Server discovery returned an invalid response. Delima used the account domain directly." };
    }
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { warning: "Server discovery returned an invalid response. Delima used the account domain directly." };
    }
    return { config: parsed as WellKnownResponse };
  } catch {
    return { warning: "Server discovery could not be completed. Delima used the account domain directly." };
  } finally {
    clearTimeout(timer);
  }
}

function safeIdentityServer(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return requireServerUrl(value);
  } catch {
    return undefined;
  }
}

export async function discoverMatrixLogin(
  input: { readonly accountAddress?: string; readonly serverAddress?: string },
  options: {
    readonly factory?: MatrixClientFactory;
    readonly fetcher?: typeof fetch;
  } = {},
): Promise<MatrixLoginDiscovery> {
  const explicit = input.serverAddress?.trim() ? normalizeServerUrl(input.serverAddress) : undefined;
  if (explicit && !explicit.ok) {
    throw new MatrixGatewayError("invalid-server", explicit.message, true);
  }
  const explicitServer = explicit?.url;
  const domain = input.accountAddress
    ? domainFromAccountAddress(input.accountAddress)
    : undefined;
  if (!explicitServer && !domain) {
    throw new MatrixGatewayError(
      "invalid-server",
      "Enter a secure server address or a complete Matrix account address.",
      true,
    );
  }

  let serverUrl = explicitServer;
  let source: MatrixLoginDiscovery["source"] = "direct";
  let identityServerUrl: string | undefined;
  let warning: string | undefined;
  if (!serverUrl && domain) {
    const discovered = await fetchWellKnown(
      domain,
      options.fetcher ?? fetch,
    );
    const discoveredUrl = discovered.config?.["m.homeserver"]?.base_url;
    if (typeof discoveredUrl === "string") {
      try {
        serverUrl = requireServerUrl(discoveredUrl);
        source = "well-known";
      } catch {
        warning = "Server discovery returned an unsafe address. Delima used the account domain directly.";
      }
    }
    identityServerUrl = safeIdentityServer(
      discovered.config?.["m.identity_server"]?.base_url,
    );
    warning ??= discovered.warning;
    serverUrl ??= requireServerUrl(`https://${domain}`);
  }

  const factory = options.factory ?? new OfficialMatrixClientFactory();
  const lookup = (baseUrl: string) => readLoginOptions(baseUrl, factory);
  try {
    return {
      ...await lookup(serverUrl!),
      source,
      ...(identityServerUrl ? { identityServerUrl } : {}),
      ...(warning ? { warning } : {}),
    };
  } catch (error) {
    // An address can be a Matrix server name whose client API lives on a
    // different origin. Keep a working explicit API address as the first choice.
    const explicitUrl = explicitServer ? new URL(explicitServer) : undefined;
    if (explicitUrl?.protocol === "https:") {
      const { config } = await fetchWellKnown(explicitUrl.host, options.fetcher ?? fetch);
      const advertised = config?.["m.homeserver"]?.base_url;
      const delegatedServer = typeof advertised === "string" ? directServer(advertised) : undefined;
      if (delegatedServer && delegatedServer !== explicitServer) {
        const delegatedIdentity = safeIdentityServer(config?.["m.identity_server"]?.base_url);
        return {
          ...await lookup(delegatedServer),
          source: "well-known",
          ...(delegatedIdentity ? { identityServerUrl: delegatedIdentity } : {}),
        };
      }
    }
    throw error;
  }
}

async function readLoginOptions(
  serverUrl: string,
  factory: MatrixClientFactory,
): Promise<Omit<MatrixLoginDiscovery, "source" | "warning" | "identityServerUrl">> {
  let handle: Awaited<ReturnType<MatrixClientFactory["create"]>> | undefined;
  try {
    handle = await factory.create({ baseUrl: serverUrl });
    const [legacy, oauth] = await Promise.allSettled([
      handle.client.loginFlows?.(),
      handle.client.getAuthMetadata?.(),
    ]);
    const oauthSupported = oauth.status === "fulfilled" && Boolean(oauth.value?.registration_endpoint);
    const flows = legacy.status === "fulfilled" ? legacy.value?.flows ?? [] : [];
    const ssoFlows = flows.filter(
      (flow) => flow.type === "m.login.sso" || flow.type === "m.login.cas",
    );
    const preferredSso = ssoFlows.some((flow) => flow.oauth_aware_preferred === true);
    const passwordSupported = !preferredSso && flows.some(
      (flow) => flow.type === "m.login.password",
    );
    if (!passwordSupported && !ssoFlows.length && !oauthSupported) {
      if (legacy.status === "rejected") throw legacy.reason;
      if (oauth.status === "rejected" && legacy.value === undefined) throw oauth.reason;
      throw new MatrixGatewayError(
        "server-unavailable",
        "This address did not advertise any sign-in options Delima supports.",
        true,
        undefined,
        "NO_SUPPORTED_LOGIN_METHODS",
      );
    }
    const providers = ssoFlows.flatMap((flow) =>
      (flow.identity_providers ?? []).map((provider) => ({
        id: provider.id,
        name: provider.name,
        ...(provider.icon ? { icon: provider.icon } : {}),
        ...(provider.brand ? { brand: provider.brand } : {}),
      })),
    );
    return {
      serverUrl,
      passwordSupported,
      ssoSupported: ssoFlows.length > 0,
      ...(oauthSupported ? { oauthSupported: true } : {}),
      providers,
    };
  } catch (error) {
    throw mapLoginError(error);
  } finally {
    handle?.client.stopClient();
  }
}

export async function createMatrixSsoUrl(
  request: {
    readonly serverUrl: string;
    readonly redirectUrl: string;
    readonly providerId?: string;
  },
  factory: MatrixClientFactory = new OfficialMatrixClientFactory(),
): Promise<string> {
  const serverUrl = requireServerUrl(request.serverUrl);
  const redirectUrl = new URL(request.redirectUrl);
  const isLocalHttp =
    redirectUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(redirectUrl.hostname);
  if (redirectUrl.protocol !== "https:" && !isLocalHttp) {
    throw new MatrixGatewayError(
      "invalid-server",
      "Single sign-on requires a secure return address.",
      false,
    );
  }
  const handle = await factory.create({ baseUrl: serverUrl });
  try {
    if (!handle.client.getSsoLoginUrl) {
      throw new MatrixGatewayError(
        "invalid-credentials",
        "Single sign-on is not available on this server.",
        false,
      );
    }
    const flows = await handle.client.loginFlows?.();
    const type = flows?.flows.some((flow) => flow.type === "m.login.sso")
      ? "sso" : flows?.flows.some((flow) => flow.type === "m.login.cas") ? "cas" : "sso";
    const url = new URL(handle.client.getSsoLoginUrl(
      redirectUrl.toString(),
      type,
      request.providerId,
    ));
    url.searchParams.set("action", "login");
    return url.toString();
  } finally {
    handle.client.stopClient();
  }
}
