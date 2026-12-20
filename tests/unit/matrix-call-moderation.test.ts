import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { MatrixClient, MatrixCall } from "matrix-js-sdk";
import { MatrixDirectCalls } from "@/src/matrix/direct-calls";
import { readRoomModeration, moderateRoom } from "@/src/matrix/moderation";
import { elementCallRoomUrl } from "@/src/domain/call";

describe("direct Matrix calls", () => {
  it("starts a video call, requests 1080p60 for the screen feed, and hangs up on detach", async () => {
    const track = {
      applyConstraints: vi.fn().mockResolvedValue(undefined),
      getSettings: () => ({ width: 1920, height: 1080, frameRate: 60 }),
    };
    const sender = { track, getParameters: () => ({ encodings: [{}] }), setParameters: vi.fn().mockResolvedValue(undefined) };
    const screen = { purpose: "m.screenshare", isLocal: () => true, stream: { getVideoTracks: () => [track] } };
    const call = Object.assign(new EventEmitter(), {
      roomId: "!room:example.org",
      state: "connected",
      type: "video",
      placeVideoCall: vi.fn().mockResolvedValue(undefined),
      isMicrophoneMuted: () => false,
      isLocalVideoMuted: () => false,
      isScreensharing: () => false,
      getLocalFeeds: () => [screen],
      getRemoteFeeds: () => [],
      setScreensharingEnabled: vi.fn().mockResolvedValue(true),
      peerConn: { getSenders: () => [sender] },
      hangup: vi.fn(),
    });
    const client = Object.assign(new EventEmitter(), {
      createCall: vi.fn(() => call as unknown as MatrixCall),
      getRoom: () => ({ name: "Call room" }),
    });
    const changed = vi.fn();
    const calls = new MatrixDirectCalls(changed, () => true);
    calls.attach(client as unknown as MatrixClient);
    await calls.start(call.roomId, true);
    expect(call.placeVideoCall).toHaveBeenCalledOnce();
    await calls.control("screen");
    expect(track.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({
      height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 60, max: 60 },
    }));
    expect(sender.setParameters).toHaveBeenCalledWith({ encodings: [{ maxFramerate: 60, maxBitrate: 8_000_000 }] });
    calls.detach();
    expect(call.hangup).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith();
  });

  it("uses the configured Element Call origin without passing account credentials", () => {
    const url = new URL(elementCallRoomUrl("https://call.example.org", "!room:example.org", "@alex:example.org")!);
    expect(url.pathname).toBe("/room/");
    expect(new URLSearchParams(url.hash.slice(2)).get("roomId")).toBe("!room:example.org");
    expect(elementCallRoomUrl("http://call.example.org", "!room:example.org", "@alex:example.org")).toBeUndefined();
  });
});

describe("Matrix room moderation", () => {
  it("exposes kick and ban only below the caller’s level and keeps other power fields", async () => {
    const levels = { users: { "@equal:example.org": 50 }, ban: 50, redact: 50, events: { "m.room.topic": 25 } };
    const room = {
      getMyMembership: () => "join",
      getMember: (id: string) => id === "@me:example.org" ? { powerLevel: 50 } : null,
      currentState: {
        maySendStateEvent: () => true,
        getStateEvents: (type: string) => type === "m.room.power_levels" ? { getContent: () => levels } : null,
      },
    };
    const sdk = {
      getRoom: () => room,
      getUserId: () => "@me:example.org",
      members: vi.fn().mockResolvedValue({ chunk: [
        { state_key: "@equal:example.org", content: { membership: "join" } },
        { state_key: "@regular:example.org", content: { membership: "join" } },
      ] }),
      kick: vi.fn(),
      ban: vi.fn(),
      getStateEvent: vi.fn().mockResolvedValue(levels),
      sendStateEvent: vi.fn(),
    };
    const client = sdk as unknown as MatrixClient;
    const roster = await readRoomModeration(client, "!room:example.org");
    expect(roster.members.map(({ canKick, canBan }) => [canKick, canBan])).toEqual([[false, false], [true, true]]);
    await expect(moderateRoom(client, "!room:example.org", { type: "ban", userId: "@equal:example.org" })).rejects.toThrow(/permission/);
    expect(sdk.ban).not.toHaveBeenCalled();
    await moderateRoom(client, "!room:example.org", { type: "kick", userId: "@regular:example.org", reason: "  Spam  " });
    expect(sdk.kick).toHaveBeenCalledWith("!room:example.org", "@regular:example.org", "Spam");
    await moderateRoom(client, "!room:example.org", { type: "permission", key: "redact", level: 40 });
    expect(sdk.sendStateEvent).toHaveBeenCalledWith("!room:example.org", "m.room.power_levels", { ...levels, redact: 40 }, "");
  });
});
