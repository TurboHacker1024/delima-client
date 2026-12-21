import type { MatrixClient } from "matrix-js-sdk";
import { describe, expect, it, vi } from "vitest";
import { readRoomMemberModeration, readRoomModeration, moderateRoom } from "@/src/matrix/moderation";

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
