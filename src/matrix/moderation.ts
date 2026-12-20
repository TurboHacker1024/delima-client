import type { MatrixClient, Room } from "matrix-js-sdk";
import { EventType } from "matrix-js-sdk/lib/@types/event.js";
import { HistoryVisibility, JoinRule } from "matrix-js-sdk/lib/@types/partials.js";
import type { IPowerLevelsContent } from "matrix-js-sdk/lib/models/room-state.js";
import { shouldUseHydraForRoomVersion } from "matrix-js-sdk/lib/utils/roomVersion.js";
import type { MemberModerationAction, ModerationMember, RoomModerationAction, RoomModerationView, RoomPermission } from "../domain/room-moderation";

const powerEvent = EventType.RoomPowerLevels;
const permissionDefaults: Record<RoomPermission, number> = { invite: 0, kick: 50, ban: 50, redact: 50, events_default: 0 };
const roomPermissions = Object.keys(permissionDefaults) as RoomPermission[];
const memberId = /^@[^\s:]+:[^\s]+$/u;

function requireJoinedRoom(client: MatrixClient, roomId: string): { room: Room; userId: string } {
  const room = client.getRoom(roomId);
  const userId = client.getUserId();
  if (!room || room.getMyMembership() !== "join" || !userId) throw new Error("Join this room to manage it.");
  return { room, userId };
}

async function readState(client: MatrixClient, roomId: string, type: EventType, key: string) {
  try {
    return await client.getStateEvent(roomId, type, key);
  } catch (error) {
    if ((error as { errcode?: string } | null)?.errcode === "M_NOT_FOUND") return undefined;
    throw error;
  }
}

function roomPower(room: Room, userId: string, content: IPowerLevelsContent | undefined) {
  const create = room.currentState.getStateEvents(EventType.RoomCreate, "");
  const version = create?.getContent().room_version ?? "1";
  const infiniteCreators = shouldUseHydraForRoomVersion(version);
  const creator = infiniteCreators ? create?.getSender() : create?.getContent().creator ?? create?.getSender();
  const additionalCreators: unknown = create?.getContent().additional_creators;
  const power = content ?? (!infiniteCreators && creator ? { users: { [creator]: 100 } } : {});
  const readLevel = (value: unknown, fallback: number): number => {
    // Room versions before v10 permitted integer strings in power level events.
    const level = /^[1-9]$/u.test(version) && typeof value === "string" && /^[+-]?\d+$/u.test(value) ? Number(value) : value;
    return typeof level === "number" && Number.isSafeInteger(level) ? level : fallback;
  };
  const get = (key: RoomPermission): number => readLevel(power[key], permissionDefaults[key]);
  const defaultLevel = readLevel(power.users_default, 0);
  const level = (id: string): number => infiniteCreators &&
    (id === creator || (Array.isArray(additionalCreators) && additionalCreators.includes(id)))
    ? Infinity : readLevel(power.users?.[id], defaultLevel);
  const myLevel = level(userId);
  const eventLevel = (type: string, fallback: number) => readLevel(power.events?.[type], fallback);
  const canEdit = (type: string) => myLevel >= eventLevel(type, readLevel(power.state_default, 50));
  const canEditPower = canEdit(powerEvent);
  const canKick = myLevel >= get("kick");
  const canBan = myLevel >= get("ban");
  const canRedact = myLevel >= Math.max(get("redact"), eventLevel(EventType.RoomRedaction, get("events_default")));
  // Matrix has configurable thresholds, with 50 as the customary moderator level.
  const canViewPower = myLevel >= 50 || (myLevel > defaultLevel && (canKick || canBan || canRedact || canEditPower));
  const postingLevels = [EventType.RoomMessage, EventType.RoomMessageEncrypted, EventType.Sticker]
    .map((type) => eventLevel(type, get("events_default")));
  const postingLevel = Math.min(...postingLevels);
  const muteLevel = postingLevel - 1;
  const canEditPermission = (permission: RoomPermission) =>
    canViewPower && canEditPower && readLevel(power[permission], -Infinity) <= myLevel;
  return { power, get, level, myLevel, defaultLevel, canEdit, canEditPower, canEditPermission, canViewPower, canKick, canBan, postingLevel, muteLevel };
}

function memberModeration(
  rules: ReturnType<typeof roomPower>,
  id: string,
  name: unknown,
  membership: ModerationMember["membership"],
): ModerationMember {
  const powerLevel = rules.level(id);
  const outranks = rules.myLevel > powerLevel;
  const canEditJoined = outranks && membership === "join" && rules.canEditPower;
  const actions: MemberModerationAction[] = [];
  if (outranks) {
    if (rules.canKick && membership !== "leave" && membership !== "ban") actions.push("kick");
    if (rules.canBan && membership !== "ban") actions.push("ban");
    if (rules.canBan && rules.canKick && membership === "ban") actions.push("unban");
    if (canEditJoined && powerLevel >= rules.postingLevel && Number.isSafeInteger(rules.muteLevel)) actions.push("mute");
    if (canEditJoined && powerLevel < rules.postingLevel && Object.hasOwn(rules.power.users ?? {}, id) &&
      rules.defaultLevel >= rules.postingLevel && rules.defaultLevel <= rules.myLevel) actions.push("unmute");
  }
  return {
    userId: id,
    name: typeof name === "string" && name.trim() ? name : id,
    membership,
    ...(rules.canViewPower ? { powerLevel } : {}),
    actions,
    canSetPower: canEditJoined && rules.canViewPower,
  };
}

function memberMembership(value: unknown): ModerationMember["membership"] {
  return value === "join" || value === "invite" || value === "ban" || value === "knock" ? value : "leave";
}

export async function readRoomMemberModeration(client: MatrixClient, roomId: string, target: string): Promise<ModerationMember | undefined> {
  const { room, userId } = requireJoinedRoom(client, roomId);
  if (userId === target || !memberId.test(target)) return;
  const content = await readState(client, roomId, powerEvent, "");
  const rules = roomPower(room, userId, content);
  if (!rules.canViewPower && !rules.canKick && !rules.canBan && !rules.canEditPower) return;
  const member = await readState(client, roomId, EventType.RoomMember, target);
  const view = memberModeration(rules, target, member?.displayname, memberMembership(member?.membership));
  if (view.actions.length || view.powerLevel !== undefined) return view;
}

export async function readRoomModeration(client: MatrixClient, roomId: string): Promise<RoomModerationView> {
  const { room, userId } = requireJoinedRoom(client, roomId);
  const response = await client.members(roomId, undefined, "leave");
  const content = await readState(client, roomId, powerEvent, "");
  const rules = roomPower(room, userId, content);
  const members: ModerationMember[] = [];
  for (const event of response.chunk ?? []) {
    const id = event.state_key;
    const membership = memberMembership(event.content.membership);
    if (!id || id === userId || membership === "leave") continue;
    members.push(memberModeration(rules, id, event.content.displayname, membership));
  }
  members.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
  const state = (type: string) => room.currentState.getStateEvents(type, "")?.getContent();
  return {
    members,
    canBan: rules.canBan,
    ...(rules.canViewPower ? {
      power: {
        max: Math.min(Number.MAX_SAFE_INTEGER, rules.myLevel),
        permissions: Object.fromEntries(roomPermissions.map((key) => [
          key, { level: rules.get(key), canEdit: rules.canEditPermission(key) },
        ])) as NonNullable<RoomModerationView["power"]>["permissions"],
      },
    } : {}),
    ...(rules.canEdit("m.room.name") ? { name: state("m.room.name")?.name ?? "" } : {}),
    ...(rules.canEdit("m.room.topic") ? { topic: state("m.room.topic")?.topic ?? "" } : {}),
    ...(rules.canEdit("m.room.join_rules") ? { joinRule: state("m.room.join_rules")?.join_rule ?? "invite" } : {}),
    ...(rules.canEdit("m.room.history_visibility") ? { history: state("m.room.history_visibility")?.history_visibility ?? "shared" } : {}),
  };
}

export async function moderateRoom(client: MatrixClient, roomId: string, action: RoomModerationAction): Promise<void> {
  const { room, userId } = requireJoinedRoom(client, roomId);
  const target = "userId" in action ? action.userId.trim() : "";
  if ("userId" in action && (!memberId.test(target) || target === userId)) {
    throw new Error("You don’t have permission to manage that member.");
  }
  const [content, member] = await Promise.all([
    readState(client, roomId, powerEvent, ""),
    target ? readState(client, roomId, EventType.RoomMember, target) : undefined,
  ]);
  const rules = roomPower(room, userId, content);
  if ("userId" in action) {
    const view = memberModeration(rules, target, member?.displayname, memberMembership(member?.membership));
    if (action.type === "power") {
      if (!view.canSetPower || (action.level !== undefined && (!Number.isSafeInteger(action.level) || action.level > rules.myLevel)) ||
        (action.level === undefined && rules.defaultLevel > rules.myLevel)) {
        throw new Error("You don’t have permission to assign that power level.");
      }
    } else {
      if (!view.actions.includes(action.type)) throw new Error("You don’t have permission to manage that member.");
      const reason = action.reason?.trim().slice(0, 500) || undefined;
      if (action.type === "kick" || action.type === "ban") {
        await client[action.type](roomId, target, reason);
        return;
      }
      if (action.type === "unban") {
        await client.unban(roomId, target);
        return;
      }
    }
    const users = { ...rules.power.users };
    const next = action.type === "power" ? action.level : action.type === "mute" ? rules.muteLevel : undefined;
    if (next === undefined) delete users[target];
    else users[target] = next;
    await client.sendStateEvent(roomId, powerEvent, { ...rules.power, users }, "");
    return;
  }
  if (action.type === "permission") {
    if (!rules.canEditPermission(action.key) || !Number.isSafeInteger(action.level) || action.level > rules.myLevel) {
      throw new Error("You don’t have permission to change this threshold.");
    }
    await client.sendStateEvent(roomId, powerEvent, { ...rules.power, [action.key]: action.level }, "");
    return;
  }
  const stateEvent = action.type === "name" ? { type: EventType.RoomName as const, body: { name: action.value.trim().slice(0, 255) } }
    : action.type === "topic" ? { type: EventType.RoomTopic as const, body: { topic: action.value.trim().slice(0, 1000) } }
    : action.type === "join-rule" ? { type: EventType.RoomJoinRules as const, body: { join_rule: action.value as JoinRule } }
    : { type: EventType.RoomHistoryVisibility as const, body: { history_visibility: action.value as HistoryVisibility } };
  if (!rules.canEdit(stateEvent.type)) throw new Error("You don’t have permission to edit those room settings.");
  await client.sendStateEvent(roomId, stateEvent.type, stateEvent.body, "");
}
