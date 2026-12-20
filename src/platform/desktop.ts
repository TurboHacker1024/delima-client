import { invoke, isTauri } from "@tauri-apps/api/core";

export { isTauri as isDesktop };

interface DesktopRedirect {
  port: number;
  redirectUri: string;
}

let activeSignIn: { port?: number } | undefined;

export async function desktopGiphyKey(): Promise<string | undefined> {
  if (!isTauri()) return undefined;
  return (await invoke<string | null>("desktop_giphy_key").catch(() => null)) ?? undefined;
}

export async function desktopSignIn(
  flow: "oauth" | "sso",
  makeRequest: (redirectUri: string) => Promise<{ authorizationUrl: string; expectedState: string }>,
): Promise<URL> {
  const attempt: { port?: number } = {};
  activeSignIn = attempt;
  try {
    const redirect = await invoke<DesktopRedirect>("prepare_desktop_sign_in");
    attempt.port = redirect.port;
    if (activeSignIn !== attempt) throw new DOMException("Browser sign-in cancelled.", "AbortError");
    const request = await makeRequest(redirect.redirectUri);
    if (activeSignIn !== attempt) throw new DOMException("Browser sign-in cancelled.", "AbortError");
    const callback = await invoke<string>("receive_desktop_sign_in", {
      port: redirect.port,
      flow,
      ...request,
    });
    return new URL(callback);
  } catch (error) {
    if (activeSignIn !== attempt) throw new DOMException("Browser sign-in cancelled.", "AbortError");
    throw error;
  } finally {
    if (activeSignIn === attempt) activeSignIn = undefined;
    if (attempt.port !== undefined) {
      await invoke("cancel_desktop_sign_in", { port: attempt.port }).catch(() => undefined);
    }
  }
}

export async function cancelDesktopSignIn() {
  const port = activeSignIn?.port;
  activeSignIn = undefined;
  if (port !== undefined) await invoke("cancel_desktop_sign_in", { port });
}
