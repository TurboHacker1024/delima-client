import { describe, expect, it, vi } from "vitest";
import {
  createMatrixSsoUrl,
  discoverMatrixLogin,
} from "@/src/matrix/discovery";
import type {
  MatrixClientFactory,
  MatrixSdkClient,
} from "@/src/matrix/sdk-types";

function factoryFor(client: Partial<MatrixSdkClient>): MatrixClientFactory {
  return {
    create: vi.fn(async () => ({
      client: {
        on: vi.fn(),
        off: vi.fn(),
        startClient: vi.fn(),
        stopClient: vi.fn(),
        getUserId: vi.fn(() => null),
        getRooms: vi.fn(() => []),
        getRoom: vi.fn(() => null),
        ...client,
      },
      storageNamespace: "test",
    })),
  };
}

describe("Matrix login discovery", () => {
  it("uses validated well-known configuration and reports SSO providers", async () => {
    const factory = factoryFor({
      loginFlows: vi.fn(async () => ({
        flows: [
          { type: "m.login.password" },
          {
            type: "m.login.sso",
            identity_providers: [
              { id: "work", name: "Work account", brand: "microsoft" },
            ],
          },
        ],
      })),
    });
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          "m.homeserver": { base_url: "https://matrix.example.org/" },
          "m.identity_server": { base_url: "https://identity.example.org" },
        }),
        { status: 200 },
      ),
    );

    await expect(
      discoverMatrixLogin(
        { accountAddress: "@alex:example.org" },
        { factory, fetcher },
      ),
    ).resolves.toEqual({
      serverUrl: "https://matrix.example.org",
      identityServerUrl: "https://identity.example.org",
      passwordSupported: true,
      ssoSupported: true,
      providers: [
        { id: "work", name: "Work account", brand: "microsoft" },
      ],
      source: "well-known",
    });
  });

  it("falls back to the account domain with an honest warning", async () => {
    const factory = factoryFor({
      loginFlows: vi.fn(async () => ({ flows: [{ type: "m.login.password" }] })),
    });
    const fetcher = vi.fn(async () => new Response("not found", { status: 404 }));
    const result = await discoverMatrixLogin(
      { accountAddress: "@alex:example.org" },
      { factory, fetcher },
    );
    expect(result.serverUrl).toBe("https://example.org");
    expect(result.source).toBe("direct");
    expect(result.passwordSupported).toBe(true);
  });

  it("uses an explicit validated server without making a well-known request", async () => {
    const stopClient = vi.fn();
    const factory = factoryFor({
      stopClient,
      loginFlows: vi.fn(async () => ({
        flows: [{ type: "m.login.sso" }, { type: "m.login.cas" }],
      })),
    });
    const fetcher = vi.fn();

    await expect(
      discoverMatrixLogin(
        {
          accountAddress: "@alex:ignored.example.org",
          serverAddress: "matrix.example.org/",
        },
        { factory, fetcher },
      ),
    ).resolves.toEqual({
      serverUrl: "https://matrix.example.org",
      passwordSupported: false,
      ssoSupported: true,
      providers: [],
      source: "direct",
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(stopClient).toHaveBeenCalledTimes(1);
  });

  it("follows well-known when an entered server name delegates its client API", async () => {
    const loginFlows = vi.fn()
      .mockRejectedValueOnce({ httpStatus: 404 })
      .mockResolvedValueOnce({ flows: [{ type: "m.login.password" }] });
    const stopClient = vi.fn();
    const factory = factoryFor({ loginFlows, stopClient });
    const fetcher = vi.fn(async () => Response.json({
      "m.homeserver": { base_url: "https://matrix.example.org" },
    }));

    await expect(discoverMatrixLogin({ serverAddress: "example.org" }, { factory, fetcher }))
      .resolves.toMatchObject({
        serverUrl: "https://matrix.example.org",
        source: "well-known",
        passwordSupported: true,
      });
    expect(fetcher).toHaveBeenCalledWith("https://example.org/.well-known/matrix/client", expect.anything());
    expect(factory.create).toHaveBeenNthCalledWith(1, { baseUrl: "https://example.org" });
    expect(factory.create).toHaveBeenNthCalledWith(2, { baseUrl: "https://matrix.example.org" });
    expect(stopClient).toHaveBeenCalledTimes(2);
  });

  it("reports the HTTP failure when a server name has no usable delegated address", async () => {
    const factory = factoryFor({
      loginFlows: vi.fn().mockRejectedValue({ httpStatus: 404 }),
    });
    const fetcher = vi.fn(async () => Response.json({
      "m.homeserver": { base_url: "http://matrix.example.org" },
    }));
    await expect(discoverMatrixLogin({ serverAddress: "example.org" }, { factory, fetcher }))
      .rejects.toMatchObject({ code: "invalid-server", technicalCode: "HTTP_404" });
    expect(factory.create).toHaveBeenCalledTimes(1);
  });

  it("rejects unsafe well-known homeservers and ignores unsafe identity servers", async () => {
    const factory = factoryFor({
      loginFlows: vi.fn(async () => ({ flows: [{ type: "m.login.password" }] })),
    });
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          "m.homeserver": { base_url: "http://internal.example.org" },
          "m.identity_server": { base_url: "javascript:alert(1)" },
        }),
        { status: 200 },
      ),
    );

    const result = await discoverMatrixLogin(
      { accountAddress: "@alex:example.org" },
      { factory, fetcher },
    );
    expect(result).toMatchObject({
      serverUrl: "https://example.org",
      source: "direct",
      warning:
        "Server discovery returned an unsafe address. Delima used the account domain directly.",
    });
    expect(result).not.toHaveProperty("identityServerUrl");
  });

  it("falls back safely when well-known returns malformed JSON", async () => {
    const factory = factoryFor({
      loginFlows: vi.fn(async () => ({ flows: [{ type: "m.login.password" }] })),
    });
    const fetcher = vi.fn(async () => new Response("{broken", { status: 200 }));

    await expect(
      discoverMatrixLogin(
        { accountAddress: "@alex:example.org" },
        { factory, fetcher },
      ),
    ).resolves.toMatchObject({
      serverUrl: "https://example.org",
      source: "direct",
      warning:
        "Server discovery could not be completed. Delima used the account domain directly.",
    });
  });

  it("always stops discovery clients when login-flow inspection fails", async () => {
    const stopClient = vi.fn();
    const factory = factoryFor({
      stopClient,
      loginFlows: vi.fn(async () => {
        throw { errcode: "M_UNKNOWN", httpStatus: 503 };
      }),
    });

    await expect(
      discoverMatrixLogin(
        { serverAddress: "https://matrix.example.org" },
        { factory, fetcher: async () => new Response(null, { status: 404 }) },
      ),
    ).rejects.toMatchObject({ code: "server-unavailable" });
    expect(stopClient).toHaveBeenCalledTimes(1);
  });

  it("creates an SDK-owned SSO URL and rejects insecure callbacks", async () => {
    const getSsoLoginUrl = vi.fn(() => "https://matrix.example.org/sso/start");
    const factory = factoryFor({ getSsoLoginUrl });
    await expect(
      createMatrixSsoUrl(
        {
          serverUrl: "https://matrix.example.org",
          redirectUrl: "https://delima.example.org/?sso=1",
          providerId: "work",
        },
        factory,
      ),
    ).resolves.toBe("https://matrix.example.org/sso/start?action=login");
    expect(getSsoLoginUrl).toHaveBeenCalledWith(
      "https://delima.example.org/?sso=1",
      "sso",
      "work",
    );

    await expect(
      createMatrixSsoUrl(
        {
          serverUrl: "https://matrix.example.org",
          redirectUrl: "http://delima.example.org/",
        },
        factory,
      ),
    ).rejects.toMatchObject({ code: "invalid-server" });

    await expect(
      createMatrixSsoUrl(
        {
          serverUrl: "https://matrix.example.org",
          redirectUrl: "ftp://localhost/return",
        },
        factory,
      ),
    ).rejects.toMatchObject({ code: "invalid-server" });

    await expect(
      createMatrixSsoUrl(
        {
          serverUrl: "https://matrix.example.org",
          redirectUrl: "http://localhost:3000/return",
        },
        factory,
      ),
    ).resolves.toBe("https://matrix.example.org/sso/start?action=login");
  });

  it("stops the SSO helper client when the server lacks SSO support", async () => {
    const stopClient = vi.fn();
    const factory = factoryFor({ stopClient });

    await expect(
      createMatrixSsoUrl(
        {
          serverUrl: "https://matrix.example.org",
          redirectUrl: "https://delima.example.org/return",
        },
        factory,
      ),
    ).rejects.toMatchObject({ code: "invalid-credentials" });
    expect(stopClient).toHaveBeenCalledTimes(1);
  });
});
