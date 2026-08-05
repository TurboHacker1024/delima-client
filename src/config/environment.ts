export interface RelayEnvironment {
  defaultServerAddress?: string;
  demoModeEnabled: boolean;
}

function optionalHttpsOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(loopback && parsed.protocol === "http:")) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export const relayEnvironment: RelayEnvironment = {
  defaultServerAddress: optionalHttpsOrigin(
    process.env.NEXT_PUBLIC_RELAY_DEFAULT_SERVER,
  ),
  demoModeEnabled:
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_RELAY_ENABLE_DEMO === "true",
};
