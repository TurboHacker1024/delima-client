import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { MatrixClient, MatrixCall } from "matrix-js-sdk";
import { MatrixDirectCalls } from "@/src/matrix/direct-calls";
import { readRoomMemberModeration, readRoomModeration, moderateRoom } from "@/src/matrix/moderation";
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
  const roomId = "!room:example.org";
  const moderator = "@me:example.org";
  const equal = "@equal:example.org";
  const regular = "@regular:example.org";
  const banned = "@banned:example.org";

  function mockRoom({
    levels = { users: { [moderator]: 50, [equal]: 50 }, ban: 50, redact: 50, events: { "m.room.topic": 25 } },
    create = { room_version: "11" },
    creator = moderator,
  }: {
    levels?: Record<string, unknown>;
    create?: { room_version: string; additional_creators?: string[] };
    creator?: string;
  } = {}) {
    const members = [
      { state_key: equal, content: { membership: "join" } },
      { state_key: regular, content: { membership: "join" } },
      { state_key: banned, content: { membership: "ban" } },
    ];
    const room = {
      getMyMembership: () => "join",
      currentState: {
        getStateEvents: (type: string) => type === "m.room.create"
          ? { getContent: () => create, getSender: () => creator } : null,
      },
    };
    const sdk = {
      getRoom: () => room,
      getUserId: () => moderator,
      members: vi.fn().mockResolvedValue({ chunk: members }),
      kick: vi.fn(),
      ban: vi.fn(),
      unban: vi.fn(),
      getStateEvent: vi.fn(async (_roomId: string, type: string, key: string) =>
        type === "m.room.power_levels" ? levels : members.find(({ state_key }) => state_key === key)?.content,
      ),
      sendStateEvent: vi.fn(async (_roomId: string, _type: string, content: Record<string, unknown>) => { levels = content; }),
    };
    return { client: sdk as unknown as MatrixClient, sdk, levels };
  }

  it("limits actions to lower-power members and keeps unrelated power settings", async () => {
    const { client, sdk, levels } = mockRoom();
    const roster = await readRoomModeration(client, roomId);
    expect(roster.members.map(({ userId, actions }) => [userId, actions])).toEqual([
      [banned, ["unban"]], [equal, []], [regular, ["kick", "ban", "mute"]],
    ]);
    await expect(moderateRoom(client, roomId, { type: "ban", userId: equal })).rejects.toThrow(/permission/);
    expect(sdk.ban).not.toHaveBeenCalled();
    await moderateRoom(client, roomId, { type: "kick", userId: regular, reason: "  Spam  " });
    expect(sdk.kick).toHaveBeenCalledWith(roomId, regular, "Spam");
    await moderateRoom(client, roomId, { type: "permission", key: "redact", level: 40 });
    expect(sdk.sendStateEvent).toHaveBeenCalledWith(roomId, "m.room.power_levels", { ...levels, redact: 40 }, "");
  });

  it("mutes below all posting thresholds and unmutes to the configured member default", async () => {
    const levels = {
      users: { [moderator]: 100, [regular]: 20 }, users_default: 10, events_default: 10,
      events: { "m.room.message": 15, "m.room.encrypted": 5, "m.sticker": -2 }, notifications: { room: 60 },
    };
    const { client, sdk } = mockRoom({ levels });
    await moderateRoom(client, roomId, { type: "mute", userId: regular });
    expect(sdk.sendStateEvent).toHaveBeenLastCalledWith(roomId, "m.room.power_levels", {
      ...levels, users: { [moderator]: 100, [regular]: -3 },
    }, "");
    expect((await readRoomMemberModeration(client, roomId, regular))?.actions).toContain("unmute");
    await moderateRoom(client, roomId, { type: "unmute", userId: regular });
    expect(sdk.sendStateEvent).toHaveBeenLastCalledWith(roomId, "m.room.power_levels", {
      ...levels, users: { [moderator]: 100 },
    }, "");
  });

  it("separates delegated ban, kick and power permissions and requires both thresholds to unban", async () => {
    const { client, sdk } = mockRoom({ levels: {
      users: { [moderator]: 25 }, ban: 25, kick: 50, events: { "m.room.power_levels": 75 },
    } });
    const roster = await readRoomModeration(client, roomId);
    expect(roster.power?.permissions.kick).toEqual({ level: 50, canEdit: false });
    expect((await readRoomMemberModeration(client, roomId, regular))?.actions).toEqual(["ban"]);
    await expect(moderateRoom(client, roomId, { type: "mute", userId: regular })).rejects.toThrow(/permission/);
    await expect(moderateRoom(client, roomId, { type: "unban", userId: banned })).rejects.toThrow(/permission/);
    expect(sdk.unban).not.toHaveBeenCalled();
  });

  it("withholds power levels from regular members and protects v12 room creators", async () => {
    const { client, sdk } = mockRoom({ levels: { users: { [moderator]: 0 }, state_default: 100 }, creator: equal });
    const roster = await readRoomModeration(client, roomId);
    expect(roster.power).toBeUndefined();
    expect(roster.members.every(({ powerLevel, actions }) => powerLevel === undefined && !actions.length)).toBe(true);
    expect(await readRoomMemberModeration(client, roomId, regular)).toBeUndefined();
    await expect(moderateRoom(client, roomId, { type: "ban", userId: regular })).rejects.toThrow(/permission/);
    expect(sdk.ban).not.toHaveBeenCalled();

    const room12 = mockRoom({ levels: {}, create: { room_version: "12", additional_creators: [equal] } });
    expect(await readRoomMemberModeration(room12.client, roomId, equal)).toMatchObject({ powerLevel: Infinity, actions: [] });
    expect((await readRoomMemberModeration(room12.client, roomId, regular))?.actions).toEqual(["kick", "ban", "mute"]);
    await expect(moderateRoom(room12.client, roomId, { type: "power", userId: equal, level: 0 })).rejects.toThrow(/permission/);
  });
});
