import type { MatrixClient, Room } from "matrix-js-sdk";
import { EventType } from "matrix-js-sdk/lib/@types/event.js";
import { HistoryVisibility, JoinRule } from "matrix-js-sdk/lib/@types/partials.js";
import type { ModerationMember, RoomModerationAction, RoomModerationView, RoomPermission } from "../domain/room-moderation";

const powerEvent = EventType.RoomPowerLevels;
const permissionDefaults = { invite: 0, kick: 50, ban: 50, redact: 50, events_default: 0 };
const memberId = /^@[^\s:]+:[^\s]+$/u;

function requireJoinedRoom(client: MatrixClient, roomId: string): { room: Room; userId: string } {
  const room = client.getRoom(roomId);
  const userId = client.getUserId();
  if (!room || room.getMyMembership() !== "join" || !userId) throw new Error("Join this room to manage it.");
  return { room, userId };
}

function roomPower(room: Room, userId: string) {
  const state = room.currentState;
  const power = state.getStateEvents(powerEvent, "")?.getContent() ?? {};
  const get = (key: RoomPermission): number =>
    typeof power[key] === "number" ? power[key] : permissionDefaults[key];
  const level = (id: string): number => room.getMember(id)?.powerLevel ??
    (typeof power.users?.[id] === "number" ? power.users[id] : power.users_default ?? 0);
  const myLevel = level(userId);
  const canEdit = (type: string): boolean => state.maySendStateEvent(type, userId);
  return { state, get, level, myLevel, canEdit };
}

export async function readRoomModeration(client: MatrixClient, roomId: string): Promise<RoomModerationView> {
  const { room, userId } = requireJoinedRoom(client, roomId);
  const { get, level, myLevel, canEdit, state } = roomPower(room, userId);
  const canSetPower = canEdit(powerEvent);
  const canBan = myLevel >= get("ban");
  const response = await client.members(roomId, undefined, "leave");
  const members: ModerationMember[] = [];
  for (const event of response.chunk ?? []) {
    const id = event.state_key;
    const membership = event.content.membership;
    if (!id || id === userId || (membership !== "join" && membership !== "invite" && membership !== "ban" && membership !== "knock")) continue;
    const powerLevel = level(id);
    const outranks = myLevel > powerLevel;
    const name = event.content.displayname;
    members.push({
      userId: id, name: typeof name === "string" && name.trim() ? name : id,
      membership, powerLevel,
      canKick: outranks && myLevel >= get("kick") && membership !== "ban",
      canBan: outranks && canBan && membership !== "ban",
      canUnban: outranks && canBan && membership === "ban",
      canSetPower: outranks && canSetPower && membership === "join",
    });
  }
  members.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
  const content = (type: string) => state.getStateEvents(type, "")?.getContent();
  return {
    members, canBan, canSetPower, maxPower: Math.min(Number.MAX_SAFE_INTEGER, myLevel),
    ...(canEdit("m.room.name") ? { name: content("m.room.name")?.name ?? "" } : {}),
    ...(canEdit("m.room.topic") ? { topic: content("m.room.topic")?.topic ?? "" } : {}),
    ...(canEdit("m.room.join_rules") ? { joinRule: content("m.room.join_rules")?.join_rule ?? "invite" } : {}),
    ...(canEdit("m.room.history_visibility") ? { history: content("m.room.history_visibility")?.history_visibility ?? "shared" } : {}),
    permissions: {
      invite: get("invite"), kick: get("kick"), ban: get("ban"),
      redact: get("redact"), events_default: get("events_default"),
    },
  };
}

export async function moderateRoom(client: MatrixClient, roomId: string, action: RoomModerationAction): Promise<void> {
  const { room, userId } = requireJoinedRoom(client, roomId);
  const { get, level, myLevel, canEdit } = roomPower(room, userId);
  if ("userId" in action) {
    const target = action.userId.trim();
    if (!memberId.test(target) || target === userId || myLevel <= level(target)) {
      throw new Error("You don’t have permission to manage that member.");
    }
    if (action.type === "power") {
      if (!canEdit(powerEvent) || (action.level !== undefined && (!Number.isSafeInteger(action.level) || action.level > myLevel))) {
        throw new Error("You don’t have permission to assign that power level.");
      }
      await client.setPowerLevel(roomId, target, action.level);
    } else {
      const limit = action.type === "kick" ? "kick" : "ban";
      if (myLevel < get(limit)) throw new Error("You don’t have permission to manage that member.");
      const reason = action.reason?.trim().slice(0, 500) || undefined;
      if (action.type === "kick") await client.kick(roomId, target, reason);
      else if (action.type === "ban") await client.ban(roomId, target, reason);
      else await client.unban(roomId, target);
    }
    return;
  }
  if (action.type === "permission") {
    if (!canEdit(powerEvent) || !Number.isSafeInteger(action.level) || action.level > myLevel) {
      throw new Error("You don’t have permission to change this threshold.");
    }
    const latest = await client.getStateEvent(roomId, powerEvent, "");
    await client.sendStateEvent(roomId, powerEvent, { ...latest, [action.key]: action.level }, "");
    return;
  }
  const stateEvent = action.type === "name" ? { type: EventType.RoomName as const, body: { name: action.value.trim().slice(0, 255) } }
    : action.type === "topic" ? { type: EventType.RoomTopic as const, body: { topic: action.value.trim().slice(0, 1000) } }
    : action.type === "join-rule" ? { type: EventType.RoomJoinRules as const, body: { join_rule: action.value as JoinRule } }
    : { type: EventType.RoomHistoryVisibility as const, body: { history_visibility: action.value as HistoryVisibility } };
  if (!canEdit(stateEvent.type)) throw new Error("You don’t have permission to edit those room settings.");
  await client.sendStateEvent(roomId, stateEvent.type, stateEvent.body, "");
}
