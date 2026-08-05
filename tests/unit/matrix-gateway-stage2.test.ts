import { describe, expect, it, vi } from "vitest";
import { MatrixSdkGateway } from "@/src/matrix/gateway";
import type {
  MatrixClientFactory,
  MatrixClientHandle,
  MatrixSdkClient,
  MatrixSdkRoom,
} from "@/src/matrix/sdk-types";
import type { MatrixSession } from "@/src/matrix/types";

const ROOM_ID = "!room:example.test";

function room(): MatrixSdkRoom {
  return {
    roomId: ROOM_ID,
    name: "Project",
    getMembers: () => [],
    getMyMembership: () => "invite",
    getLiveTimeline: () => ({ getEvents: () => [] }),
    findEventById: () => undefined,
    hasEncryptionStateEvent: () => true,
  };
}

function client(
  overrides: Partial<MatrixSdkClient> = {},
): MatrixSdkClient {
  const testRoom = room();
  return {
    on: vi.fn(),
    off: vi.fn(),
    startClient: vi.fn(),
    stopClient: vi.fn(),
    getUserId: () => "@alice:example.test",
    getRooms: () => [testRoom],
    getRoom: (roomId) => (roomId === ROOM_ID ? testRoom : null),
    ...overrides,
  };
}

function queuedFactory(handles: MatrixClientHandle[]): {
  readonly factory: MatrixClientFactory;
  readonly create: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn(async () => {
    const handle = handles.shift();
    if (!handle) throw new Error("No queued Matrix client");
    return handle;
  });
  return { factory: { create }, create };
}

const session: MatrixSession = {
  id: "session",
  serverUrl: "https://example.test",
  userId: "@alice:example.test",
  deviceId: "DEVICE",
  accessToken: "access-token",
  createdAt: 1,
  lastUsedAt: 1,
};

describe("MatrixSdkGateway Stage 2 integration", () => {
  it("exchanges an SSO token and activates the returned account session", async () => {
    const anonymous = client({
      getUserId: () => null,
      getRooms: () => [],
      getRoom: () => null,
      loginRequest: vi.fn(async () => ({
        access_token: "access-token",
        user_id: "@alice:example.test",
        device_id: "DEVICE",
      })),
    });
    const authenticated = client({
      whoami: vi.fn(async () => ({
        user_id: "@alice:example.test",
        device_id: "DEVICE",
      })),
    });
    const { factory, create } = queuedFactory([
      { client: anonymous, storageNamespace: "anonymous" },
      { client: authenticated, storageNamespace: "account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory, now: () => 500 });

    await expect(
      gateway.loginWithToken({
        serverAddress: "example.test",
        loginToken: "one-time-token",
      }),
    ).resolves.toMatchObject({
      serverUrl: "https://example.test",
      userId: "@alice:example.test",
      deviceId: "DEVICE",
      accessToken: "access-token",
      createdAt: 500,
      lastUsedAt: 500,
    });
    expect(anonymous.loginRequest).toHaveBeenCalledWith({
      type: "m.login.token",
      token: "one-time-token",
      initial_device_display_name: "Delima Web",
    });
    expect(anonymous.stopClient).toHaveBeenCalledTimes(1);
    expect(create.mock.calls).toEqual([
      [{ baseUrl: "https://example.test" }],
      [
        {
          baseUrl: "https://example.test",
          session: {
            accessToken: "access-token",
            userId: "@alice:example.test",
            deviceId: "DEVICE",
          },
        },
      ],
    ]);
    expect(gateway.currentSession).toMatchObject({ accessToken: "access-token" });
  });

  it("routes directory, room creation, membership, and mute operations through the SDK", async () => {
    const searchUserDirectory = vi.fn(async () => ({
      results: [{ user_id: "@alex:example.test", display_name: "Alex" }],
    }));
    const createRoom = vi.fn(async () => ({ room_id: "!new:example.test" }));
    const invite = vi.fn(async () => ({}));
    const joinRoom = vi.fn(async () => room());
    const leave = vi.fn(async () => ({}));
    const setRoomMutePushRule = vi.fn(async () => undefined);
    const sdkClient = client({
      whoami: vi.fn(async () => ({
        user_id: "@alice:example.test",
        device_id: "DEVICE",
      })),
      searchUserDirectory,
      createRoom,
      invite,
      joinRoom,
      leave,
      setRoomMutePushRule,
    });
    const { factory } = queuedFactory([
      { client: sdkClient, storageNamespace: "account" },
    ]);
    const gateway = new MatrixSdkGateway({ factory });
    await gateway.restoreSession(session);

    await expect(gateway.searchUsers("alex")).resolves.toEqual([
      { userId: "@alex:example.test", displayName: "Alex" },
    ]);
    await expect(
      gateway.createConversation({
        name: "New room",
        inviteUserIds: ["@alex:example.test"],
        direct: true,
        encrypted: true,
      }),
    ).resolves.toBe("!new:example.test");
    await gateway.inviteUser(ROOM_ID, "@sam:example.test");
    await gateway.acceptInvitation(ROOM_ID);
    await gateway.declineInvitation(ROOM_ID);
    await gateway.setRoomMuted(ROOM_ID, true);

    expect(searchUserDirectory).toHaveBeenCalledWith({ term: "alex", limit: 20 });
    expect(createRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "New room",
        is_direct: true,
        invite: ["@alex:example.test"],
        initial_state: expect.any(Array),
      }),
    );
    expect(invite).toHaveBeenCalledWith(ROOM_ID, "@sam:example.test");
    expect(joinRoom).toHaveBeenCalledWith(ROOM_ID);
    expect(leave).toHaveBeenCalledWith(ROOM_ID);
    expect(setRoomMutePushRule).toHaveBeenCalledWith("global", ROOM_ID, true);
  });
});
