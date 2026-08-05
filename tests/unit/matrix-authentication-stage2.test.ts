import { describe, expect, it, vi } from "vitest";
import { requestTokenSession } from "@/src/matrix/authentication";
import type {
  MatrixClientFactory,
  MatrixSdkClient,
  MatrixSdkLoginResponse,
} from "@/src/matrix/sdk-types";

function tokenFactory(response: MatrixSdkLoginResponse): {
  readonly factory: MatrixClientFactory;
  readonly create: ReturnType<typeof vi.fn>;
  readonly loginRequest: ReturnType<typeof vi.fn>;
  readonly stopClient: ReturnType<typeof vi.fn>;
} {
  const loginRequest = vi.fn(async () => response);
  const stopClient = vi.fn();
  const client: MatrixSdkClient = {
    on: vi.fn(),
    off: vi.fn(),
    startClient: vi.fn(),
    stopClient,
    loginRequest,
    getUserId: () => null,
    getRooms: () => [],
    getRoom: () => null,
  };
  const create = vi.fn(async () => ({
    client,
    storageNamespace: "anonymous",
  }));
  return { factory: { create }, create, loginRequest, stopClient };
}

describe("Matrix single-sign-on token exchange", () => {
  it("exchanges the token once and retains only the resulting access session", async () => {
    const { factory, create, loginRequest, stopClient } = tokenFactory({
      access_token: "access-token",
      refresh_token: "refresh-token-must-not-be-retained",
      user_id: "@alice:example.test",
      device_id: "DEVICE",
      expires_in_ms: 60_000,
    });

    const result = await requestTokenSession(
      factory,
      {
        serverAddress: "example.test",
        loginToken: "single-use-login-token",
        deviceName: "Delima on Firefox",
      },
      () => 1_000,
    );

    expect(create).toHaveBeenCalledWith({ baseUrl: "https://example.test" });
    expect(loginRequest).toHaveBeenCalledWith({
      type: "m.login.token",
      token: "single-use-login-token",
      initial_device_display_name: "Delima on Firefox",
    });
    expect(result).toMatchObject({
      serverUrl: "https://example.test",
      userId: "@alice:example.test",
      deviceId: "DEVICE",
      accessToken: "access-token",
      createdAt: 1_000,
      lastUsedAt: 1_000,
      expiresAt: 61_000,
    });
    expect(result.id).toMatch(/^matrix:/u);
    expect(result).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(result)).not.toContain("single-use-login-token");
    expect(stopClient).toHaveBeenCalledTimes(1);
  });

  it("rejects a blank token before creating an SDK client", async () => {
    const { factory, create } = tokenFactory({
      access_token: "access-token",
      user_id: "@alice:example.test",
      device_id: "DEVICE",
    });

    await expect(
      requestTokenSession(
        factory,
        { serverAddress: "https://example.test", loginToken: "   " },
        () => 1,
      ),
    ).rejects.toMatchObject({
      code: "invalid-credentials",
      recoverable: false,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("stops the anonymous client when the server returns an incomplete session", async () => {
    const { factory, stopClient } = tokenFactory({
      access_token: "",
      user_id: "@alice:example.test",
      device_id: "DEVICE",
    });

    await expect(
      requestTokenSession(
        factory,
        {
          serverAddress: "https://example.test",
          loginToken: "one-time-token",
        },
        () => 1,
      ),
    ).rejects.toMatchObject({ code: "invalid-session" });
    expect(stopClient).toHaveBeenCalledTimes(1);
  });

  it("maps server failures without reflecting the login token", async () => {
    const { factory, loginRequest, stopClient } = tokenFactory({
      access_token: "unused",
      user_id: "@unused:example.test",
      device_id: "UNUSED",
    });
    loginRequest.mockRejectedValueOnce({
      errcode: "M_FORBIDDEN",
      httpStatus: 403,
      message: "server included one-time-token-secret",
    });

    const error = await requestTokenSession(
      factory,
      {
        serverAddress: "https://example.test",
        loginToken: "one-time-token-secret",
      },
      () => 1,
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: "invalid-credentials",
      message: "Single sign-on was not accepted. Start the sign-in process again.",
      technicalCode: "M_FORBIDDEN",
    });
    expect(JSON.stringify(error)).not.toContain("one-time-token-secret");
    expect(stopClient).toHaveBeenCalledTimes(1);
  });
});
