import { expect, test } from "@playwright/test";

test("OAuth signs in, refreshes a rotated token, restores the session, and revokes it", async ({ page }) => {
  const homeserver = "https://matrix.example.test";
  const issuer = "https://account.example.test";
  const metadata = {
    issuer: issuer + "/",
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: issuer + "/token",
    registration_endpoint: issuer + "/register",
    revocation_endpoint: issuer + "/revoke",
    account_management_uri: issuer + "/account",
    response_types_supported: ["code"],
    response_modes_supported: ["query", "fragment"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  };
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  let deviceId: string | undefined;
  let scope = "";
  let whoamiCount = 0;
  let restoring = false;
  let refreshed = false;
  let revoked = false;

  await page.route(`${homeserver}/**`, async (route) => {
    const url = new URL(route.request().url());
    const fulfill = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith("/versions")) return fulfill({ versions: ["v1.15", "v1.20"] });
    if (url.pathname.endsWith("/auth_metadata")) return fulfill(metadata);
    if (url.pathname.endsWith("/login")) {
      return fulfill({ flows: [{ type: "m.login.password" }, { type: "m.login.sso", oauth_aware_preferred: true }] });
    }
    if (url.pathname.endsWith("/whoami")) {
      whoamiCount += 1;
      // Keep the reload validation in flight while the cached shell signs out.
      if (restoring) await new Promise((resolve) => setTimeout(resolve, 350));
      const token = route.request().headers().authorization;
      if (whoamiCount === 2 && token === "Bearer initial-token") {
        return fulfill({ errcode: "M_UNKNOWN_TOKEN", error: "Expired" }, 401);
      }
      expect(token).toBe(whoamiCount === 1 ? "Bearer initial-token" : "Bearer rotated-token");
      return fulfill({ user_id: "@oauth:example.test", device_id: deviceId });
    }
    if (url.pathname.endsWith("/sync")) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return fulfill({ next_batch: "fixture", rooms: {}, account_data: { events: [] } });
    }
    if (url.pathname.endsWith("/keys/upload")) return fulfill({ one_time_key_counts: {} });
    return fulfill({});
  });

  await page.route(`${issuer}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === "/register") {
      return route.fulfill({ status: 201, headers: cors, json: { client_id: "fixture-client" } });
    }
    if (url.pathname === "/authorize") {
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toBeTruthy();
      scope = url.searchParams.get("scope") ?? "";
      expect(scope).toContain("urn:matrix:client:api:*");
      deviceId = scope.match(/urn:matrix:client:device:([^ ]+)/u)?.[1];
      expect(deviceId).toBeTruthy();
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.hash = new URLSearchParams({
        code: "fixture-code",
        state: url.searchParams.get("state")!,
        iss: metadata.issuer,
      }).toString();
      return route.fulfill({ status: 302, headers: { location: callback.href } });
    }
    const fields = new URLSearchParams(route.request().postData() ?? "");
    expect(fields.get("client_id")).toBe("fixture-client");
    if (url.pathname === "/token") {
      refreshed = fields.get("grant_type") === "refresh_token";
      if (refreshed) expect(fields.get("refresh_token")).toBe("initial-refresh");
      else {
        expect(fields.get("code")).toBe("fixture-code");
        expect(fields.get("code_verifier")).toBeTruthy();
      }
      return route.fulfill({ headers: cors, json: {
        access_token: refreshed ? "rotated-token" : "initial-token",
        refresh_token: refreshed ? "rotated-refresh" : "initial-refresh",
        token_type: "Bearer",
        expires_in: 300,
        scope,
      } });
    }
    expect(url.pathname).toBe("/revoke");
    expect(fields.get("token")).toBe("rotated-refresh");
    revoked = true;
    return route.fulfill({ headers: cors, json: {} });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("Server address").fill(homeserver);
  await page.getByRole("button", { name: "Find sign-in options" }).click();
  await expect(page.getByText("Browser sign-in is available.")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue in browser" }).click();
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
  expect(refreshed).toBe(true);
  expect(new URL(page.url()).hash).toBe("");
  restoring = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /account menu/i }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect.poll(() => revoked).toBe(true);
});
