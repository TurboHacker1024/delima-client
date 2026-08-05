import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMatrixIgnoredUserIds } from "@/src/services/matrix-account-data";
import type { AppSession } from "@/src/domain/models";

const session: AppSession = {
  id: "privacy-session",
  serverUrl: "https://matrix.example.test/",
  userId: "@me:example.test",
  deviceId: "DEVICE",
  accessToken: "secret-access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

afterEach(() => vi.unstubAllGlobals());

describe("Matrix account-data privacy preflight", () => {
  it("loads and normalizes the authoritative ignored-user list", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          ignored_users: {
            "@z:example.test": {},
            "invalid": {},
            "@a:example.test": {},
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchMatrixIgnoredUserIds(session)).resolves.toEqual([
      "@a:example.test",
      "@z:example.test",
    ]);
    const [url, request] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain(
      "/_matrix/client/v3/user/%40me%3Aexample.test/account_data/m.ignored_user_list",
    );
    expect(request?.headers).toMatchObject({
      Authorization: "Bearer secret-access-token",
    });
    expect(request).toMatchObject({
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  });

  it("treats a missing account-data event as an empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    await expect(fetchMatrixIgnoredUserIds(session)).resolves.toEqual([]);
  });

  it("does not treat a failed request as an authoritative empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    await expect(fetchMatrixIgnoredUserIds(session)).rejects.toThrow(
      "privacy data is temporarily unavailable",
    );
  });
});
