import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";
import { EventType, MsgType, RelationType } from "matrix-js-sdk/lib/@types/event.js";
import { GuestAccess, Visibility } from "matrix-js-sdk/lib/@types/partials.js";
import { PushRuleActionName, PushRuleKind, TweakName, type IPushRules, type PushRuleAction } from "matrix-js-sdk/lib/@types/PushRules.js";
import { M_POLL_END, M_POLL_KIND_DISCLOSED, M_POLL_RESPONSE, type PollEndEventContent, type PollStartEventContent } from "matrix-js-sdk/lib/@types/polls.js";
import { PollStartEvent } from "matrix-js-sdk/lib/extensible_events_v1/PollStartEvent.js";
import { PollResponseEvent } from "matrix-js-sdk/lib/extensible_events_v1/PollResponseEvent.js";
import { PollEndEvent } from "matrix-js-sdk/lib/extensible_events_v1/PollEndEvent.js";
import { Direction } from "matrix-js-sdk/lib/models/event-timeline.js";
import { VerificationPhase } from "matrix-js-sdk/lib/crypto-api/verification.js";
import type { Method } from "matrix-js-sdk/lib/http-api/index.js";
import { isKnownNonChatRoom } from "./chat-rooms";
import { WorkspaceVerification } from "./workspace-verification";
import { powerEventLabels } from "../domain/workspace-permissions";
import { messageMentions } from "./operations";
import type { MatrixSdkClient, MatrixSdkRoom } from "./sdk-types";

const spaceChild = EventType.SpaceChild;
const pinned = EventType.RoomPinnedEvents;
const widgets = "im.vector.modular.widgets";
const safeUrl = (value: string) => {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Enter an HTTPS URL.");
  return url.href;
};

export interface WorkspaceRoom {
  id: string;
  name: string;
  alias?: string;
  topic?: string;
  joined: boolean;
  space?: boolean;
  favorite?: boolean;
  lowPriority?: boolean;
}

export interface WorkspaceMessage {
  id: string;
  sender: string;
  body: string;
  timestamp: number;
  attachment?: boolean;
}

export interface ContactVerification {
  sid: string;
  clientSecret: string;
  submitUrl?: string;
}

function passwordChallenge(error: unknown) {
  const challenge = error as {
    httpStatus?: number;
    data?: { session?: string; flows?: { stages: string[] }[]; completed?: string[] };
  } | null;
  if (challenge?.httpStatus !== 401 || !challenge.data?.session) return;
  const completed = challenge.data.completed ?? [];
  return challenge.data.flows?.some(({ stages }) =>
    stages.includes("m.login.password") && stages.every((stage) =>
      stage === "m.login.password" || completed.includes(stage),
    ),
  ) ? challenge.data.session : undefined;
}

export class MatrixWorkspace {
  constructor(
    private readonly client: () => MatrixClient,
    private readonly roomGuard: (roomId: string) => void,
    private readonly isBlocked: (userId: string) => boolean,
    private readonly profileChanged: (name: string) => void,
    private readonly isDiscoveredSpace: (roomId: string) => boolean = () => false,
  ) {}

  private joined(roomId: string) {
    this.roomGuard(roomId);
    const client = this.client();
    const room = client.getRoom(roomId);
    if (!room || room.getMyMembership() !== "join") throw new Error("Join the room first.");
    return { client, room, userId: client.getSafeUserId() };
  }

  private editable(roomId: string, type: string) {
    const context = this.joined(roomId);
    if (!context.room.currentState.maySendStateEvent(type, context.userId)) throw new Error("Your room permissions don’t allow this change.");
    return context;
  }

  callContext(roomId: string) {
    const { client, room } = this.joined(roomId);
    return { client, room };
  }

  listRooms(): WorkspaceRoom[] {
    return this.client().getVisibleRooms()
      .filter((room) => room.getMyMembership() === "join" && !isKnownNonChatRoom(room))
      .map((room) => ({ id: room.roomId, name: room.name, joined: true }));
  }

  listDirectoryRooms(): WorkspaceRoom[] {
    return this.client().getVisibleRooms().filter((room) => room.getMyMembership() === "join").map((room) => ({
      id: room.roomId, name: room.name, joined: true,
      space: room.isSpaceRoom() || this.isDiscoveredSpace(room.roomId),
      favorite: Object.hasOwn(room.tags, "m.favourite"), lowPriority: Object.hasOwn(room.tags, "m.lowpriority"),
    }));
  }

  async publicRooms(query: string, since?: string) {
    const response = await this.client().publicRooms({ limit: 30, since, filter: { generic_search_term: query.trim() } });
    const joined = new Set(this.listDirectoryRooms().map(({ id }) => id));
    return {
      rooms: response.chunk.map((room): WorkspaceRoom => ({
        id: room.room_id, name: room.name || room.canonical_alias || room.room_id, alias: room.canonical_alias,
        topic: room.topic, joined: joined.has(room.room_id), space: room.room_type === "m.space",
      })),
      next: response.next_batch,
    };
  }

  async spaceRooms(space: string, next?: string) {
    const client = this.client();
    const result = await client.getRoomHierarchy(space, 50, 1, false, next);
    return {
      rooms: result.rooms.filter(({ room_id }) => room_id !== space).map((room): WorkspaceRoom => ({
        id: room.room_id, name: room.name || room.canonical_alias || room.room_id, alias: room.canonical_alias, topic: room.topic,
        joined: client.getRoom(room.room_id)?.getMyMembership() === "join", space: room.room_type === "m.space",
      })),
      next: result.next_batch,
    };
  }

  async createSpace(name: string, isPublic: boolean) {
    return (await this.client().createRoom({
      name: name.trim(), creation_content: { type: "m.space" }, visibility: isPublic ? Visibility.Public : Visibility.Private,
      ...(isPublic ? { initial_state: [{ type: EventType.RoomJoinRules, state_key: "", content: { join_rule: "public" } }] } : {}),
    })).room_id;
  }

  async setSpaceChild(spaceId: string, childId: string, include: boolean) {
    const { client, room } = this.editable(spaceId, spaceChild);
    if ((!room.isSpaceRoom() && !this.isDiscoveredSpace(spaceId)) || childId === spaceId) throw new Error("Choose a room to add to this Space.");
    const server = client.getDomain();
    if (!server) throw new Error("Your Matrix server is unavailable.");
    if (include) this.joined(childId);
    await client.sendStateEvent(spaceId, spaceChild, include ? { via: [server] } : {}, childId);
  }

  canManageSpace(id: string) {
    const client = this.client();
    return Boolean(client.getRoom(id)?.currentState.maySendStateEvent(spaceChild, client.getSafeUserId()));
  }

  private async readEvent(roomId: string, id: string) {
    const { client, room } = this.joined(roomId);
    const event = room.findEventById(id) ?? client.getEventMapper()(await client.fetchRoomEvent(roomId, id));
    await client.decryptEventIfNeeded(event);
    return event;
  }

  private visibleMessage(event: MatrixEvent): WorkspaceMessage | undefined {
    const id = event.getId();
    const sender = event.getSender();
    const content = event.getContent();
    if (!id || !sender || event.isRedacted() || this.isBlocked(sender) ||
      event.getType() !== EventType.RoomMessage || typeof content.body !== "string") return;
    return {
      id, sender, body: content.body, timestamp: event.getTs(),
      attachment: ["m.file", "m.audio", "m.image", "m.video"].includes(content.msgtype ?? ""),
    };
  }

  async threads(roomId: string, from?: string) {
    const { client, room } = this.joined(roomId);
    try {
      const page = await client.createThreadListMessagesRequest(roomId, from ?? null, 30, Direction.Backward);
      const events = page.chunk.map(client.getEventMapper());
      await Promise.allSettled(events.map((event) => client.decryptEventIfNeeded(event)));
      return { messages: events.flatMap((event) => this.visibleMessage(event) ?? []), next: page.end };
    } catch (error) {
      if (from || !["M_UNRECOGNIZED", "M_NOT_FOUND"].includes((error as { errcode?: string }).errcode ?? "")) throw error;
      return { messages: room.getThreads().flatMap((thread) => thread.rootEvent ? this.visibleMessage(thread.rootEvent) ?? [] : []), next: undefined };
    }
  }

  async thread(roomId: string, root: string, from?: string) {
    const { client } = this.joined(roomId);
    const page = await client.relations(roomId, root, RelationType.Thread, EventType.RoomMessage, { dir: Direction.Backward, limit: 50, from });
    const messages = page.events.flatMap((event) => this.visibleMessage(event) ?? []).sort((a, b) => a.timestamp - b.timestamp);
    return { messages, root: page.originalEvent ? this.visibleMessage(page.originalEvent) : undefined, next: page.nextBatch };
  }

  async sendThread(roomId: string, root: string, latest: string | undefined, body: string) {
    const event = await this.readEvent(roomId, root);
    if (!this.visibleMessage(event) || event.getRelation()?.rel_type === RelationType.Thread) throw new Error("This message can’t start a thread.");
    const { client, room } = this.joined(roomId);
    if (body.includes("@") && !room.membersLoaded()) {
      await room.loadMembersIfNeeded().catch(() => undefined);
    }
    const mentions = messageMentions(
      client as unknown as MatrixSdkClient,
      room as unknown as MatrixSdkRoom,
      body,
    );
    const relation = { rel_type: RelationType.Thread as const, event_id: root, is_falling_back: true, "m.in_reply_to": { event_id: latest ?? root } };
    await client.sendMessage(roomId, root, {
      msgtype: MsgType.Text,
      body,
      ...mentions,
      "m.relates_to": relation,
    } as Parameters<MatrixClient["sendMessage"]>[2]);
  }

  async forward(roomId: string, id: string, destination: string) {
    const event = await this.readEvent(roomId, id);
    const message = this.visibleMessage(event);
    if (!message || message.attachment) throw new Error("Only text messages can be forwarded.");
    const { client } = this.joined(destination);
    await client.sendTextMessage(destination, message.body);
  }

  async report(roomId: string, id: string, reason: string) {
    const { client } = this.joined(roomId);
    await client.reportEvent(roomId, id, -100, reason.trim().slice(0, 500));
  }

  async pin(roomId: string, eventId: string, include: boolean) {
    const { client } = this.editable(roomId, pinned);
    let ids: string[] = [];
    try {
      const active = await client.getStateEvent(roomId, pinned, "");
      if (Array.isArray(active.pinned)) ids = active.pinned.filter((value): value is string => typeof value === "string");
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== "M_NOT_FOUND") throw error;
    }
    const next = include ? [...new Set([...ids, eventId])] : ids.filter((id) => id !== eventId);
    await client.sendStateEvent(roomId, pinned, { pinned: next }, "");
  }

  async pins(roomId: string) {
    const { room, userId } = this.joined(roomId);
    const ids: unknown = room.currentState.getStateEvents(pinned, "")?.getContent().pinned;
    const messages = Array.isArray(ids) ? await Promise.allSettled(ids.filter((id) => typeof id === "string")
      .slice(0, 50).map(async (id) => this.visibleMessage(await this.readEvent(roomId, id)))) : [];
    return { editable: room.currentState.maySendStateEvent(pinned, userId),
      messages: messages.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []) };
  }

  async recentMessages(roomId: string, from?: string) {
    const { client, room } = this.joined(roomId);
    const result = await client.createMessagesRequest(roomId, from ?? null, 100, Direction.Backward);
    const mapper = client.getEventMapper();
    const events = result.chunk.map(mapper);
    await Promise.allSettled(events.map((event) => client.decryptEventIfNeeded(event)));
    return { messages: events.flatMap((event) => this.visibleMessage(event) ?? []), next: result.end, name: room.name };
  }

  async preview(roomId: string, url: string) {
    const result = await this.joined(roomId).client.getUrlPreview(safeUrl(url), Date.now());
    return { title: result["og:title"], description: result["og:description"] };
  }

  polls(roomId: string) {
    const { client, room } = this.joined(roomId);
    return [...room.polls.values()].filter((poll) =>
      !client.getIgnoredUsers().includes(poll.rootEvent.getSender() ?? "")).map((poll) => ({
      id: poll.pollId, question: poll.pollEvent.question.text, ended: poll.isEnded,
    })).reverse();
  }

  async createPoll(roomId: string, question: string, answers: string[]) {
    const { client } = this.joined(roomId);
    if (!question.trim() || answers.length < 2 || answers.length > 20) throw new Error("Add a question and between 2 and 20 options.");
    const event = PollStartEvent.from(question.trim(), answers, M_POLL_KIND_DISCLOSED).serialize();
    await client.sendEvent(roomId, event.type as EventType.PollStart, event.content as PollStartEventContent);
  }

  async pollDetails(roomId: string, id: string) {
    const { room, userId, client } = this.joined(roomId);
    const poll = room.polls.get(id);
    if (!poll || client.getIgnoredUsers().includes(poll.rootEvent.getSender() ?? "")) throw new Error("This poll is unavailable.");
    const responses = await poll.getResponses();
    const votes = new Map<string, string[]>();
    const ignored = new Set(client.getIgnoredUsers());
    const available = new Set(poll.pollEvent.answers.map((option) => option.id));
    for (const event of [...(responses?.getRelations() ?? [])].sort((a, b) => a.getTs() - b.getTs())) {
      const sender = event.getSender();
      const answers = event.getContent()[M_POLL_RESPONSE.name]?.answers ?? event.getContent()[M_POLL_RESPONSE.altName]?.answers;
      if (!sender || ignored.has(sender)) continue;
      votes.set(sender, Array.isArray(answers) ? answers.filter((id) => available.has(id)).slice(0, poll.pollEvent.maxSelections) : []);
    }
    const resultsVisible = poll.isEnded || poll.pollEvent.kind === M_POLL_KIND_DISCLOSED;
    return {
      id, question: poll.pollEvent.question.text, ended: poll.isEnded, loading: poll.isFetchingResponses,
      max: poll.pollEvent.maxSelections, ownChoices: votes.get(userId) ?? [],
      canEnd: room.currentState.maySendRedactionForEvent(poll.rootEvent, userId) || poll.rootEvent.getSender() === userId,
      answers: poll.pollEvent.answers.map((option) => ({
        id: option.id, text: option.text,
        votes: resultsVisible ? [...votes.values()].filter((answers) => answers.includes(option.id)).length : undefined,
      })),
    };
  }

  async vote(roomId: string, id: string, choices: string[]) {
    const { client, room } = this.joined(roomId);
    const poll = room.polls.get(id);
    if (!poll || poll.isEnded || choices.length > poll.pollEvent.maxSelections ||
      choices.some((choice) => !poll.pollEvent.answers.some((answer) => answer.id === choice))) throw new Error("This vote is unavailable.");
    const event = PollResponseEvent.from(choices, id).serialize();
    const send = client.sendEvent as (roomId: string, type: string, content: object) => Promise<unknown>;
    await send.call(client, roomId, event.type, event.content);
  }

  async endPoll(roomId: string, id: string) {
    const { client, room, userId } = this.joined(roomId);
    const poll = room.polls.get(id);
    if (!poll || poll.isEnded || (poll.rootEvent.getSender() !== userId && !room.currentState.maySendRedactionForEvent(poll.rootEvent, userId))) {
      throw new Error("You can’t end this poll.");
    }
    const event = PollEndEvent.from(id, "Poll ended").serialize();
    await client.sendEvent(roomId, M_POLL_END.name, event.content as PollEndEventContent);
  }

  roomSettings(roomId: string) {
    const { room, userId } = this.joined(roomId);
    return {
      alias: room.getCanonicalAlias() ?? "",
      avatar: room.getMxcAvatarUrl() ?? "",
      canAlias: room.currentState.maySendStateEvent(EventType.RoomCanonicalAlias, userId),
      canPin: room.currentState.maySendStateEvent(pinned, userId),
      canAvatar: room.currentState.maySendStateEvent(EventType.RoomAvatar, userId),
      canWidgets: room.currentState.maySendStateEvent(widgets, userId),
      canPower: room.currentState.maySendStateEvent(EventType.RoomPowerLevels, userId),
      canChangeGuestAccess: room.currentState.maySendStateEvent(EventType.RoomGuestAccess, userId),
      guestAccess: room.currentState.getStateEvents(EventType.RoomGuestAccess, "")?.getContent().guest_access ?? GuestAccess.Forbidden,
      widgetList: room.currentState.getStateEvents(widgets).flatMap((event) => {
        const { name, url } = event.getContent();
        const id = event.getStateKey();
        if (!id || typeof url !== "string") return [];
        try { return [{ id, name: typeof name === "string" && name ? name : "Widget", url: safeUrl(url) }]; }
        catch { return []; }
      }),
    };
  }

  async setGuestAccess(roomId: string, allowed: boolean) {
    const { client } = this.editable(roomId, EventType.RoomGuestAccess);
    await client.sendStateEvent(roomId, EventType.RoomGuestAccess, {
      guest_access: allowed ? GuestAccess.CanJoin : GuestAccess.Forbidden,
    }, "");
  }

  async setEventThreshold(roomId: string, type: string, powerLevel: number) {
    const { client, room, userId } = this.editable(roomId, EventType.RoomPowerLevels);
    if (!Object.hasOwn(powerEventLabels, type) || !Number.isSafeInteger(powerLevel)) throw new Error("Choose an action and a whole-number power level.");
    const state = await client.getStateEvent(roomId, EventType.RoomPowerLevels, "");
    const current = room.getMember(userId)?.powerLevel ?? 0;
    const previous = state.events?.[type];
    if (powerLevel > current || (typeof previous === "number" && previous > current)) throw new Error("Your power level doesn’t allow this change.");
    await client.sendStateEvent(roomId, EventType.RoomPowerLevels, { ...state, events: { ...state.events, [type]: powerLevel } }, "");
  }

  async setAlias(roomId: string, alias: string, publish: boolean) {
    const { client, room } = this.editable(roomId, EventType.RoomCanonicalAlias);
    const local = alias.trim();
    const old = room.currentState.getStateEvents(EventType.RoomCanonicalAlias, "")?.getContent() ?? {};
    if (local) {
      if (!local.startsWith("#") || !local.includes(":")) throw new Error("Use a full Matrix alias such as #room:example.org.");
      if (local !== old.alias && !room.getAltAliases().includes(local)) {
        try { await client.createAlias(local, roomId); }
        catch (error) {
          if ((error as { errcode?: string }).errcode !== "M_ROOM_IN_USE" || (await client.getRoomIdForAlias(local)).room_id !== roomId) throw error;
        }
      }
    }
    await client.sendStateEvent(roomId, EventType.RoomCanonicalAlias, { ...old, alias: local || undefined }, "");
    await client.setRoomDirectoryVisibility(roomId, publish ? Visibility.Public : Visibility.Private);
  }

  async publishState(roomId: string) {
    return (await this.joined(roomId).client.getRoomDirectoryVisibility(roomId)).visibility === Visibility.Public;
  }

  private async uploadAvatar(client: MatrixClient, file: File) {
    if (!/^image\/(png|jpeg|gif|webp)$/u.test(file.type) || file.size > 5 * 1024 * 1024) throw new Error("Choose a PNG, JPEG, GIF, or WebP up to 5 MiB.");
    return (await client.uploadContent(file, { type: file.type })).content_uri;
  }

  async setRoomAvatar(roomId: string, file: File) {
    const { client } = this.editable(roomId, EventType.RoomAvatar);
    await client.sendStateEvent(roomId, EventType.RoomAvatar, { url: await this.uploadAvatar(client, file) }, "");
  }

  async removeRoomAvatar(roomId: string) {
    const { client } = this.editable(roomId, EventType.RoomAvatar);
    await client.sendStateEvent(roomId, EventType.RoomAvatar, {}, "");
  }

  async setWidget(roomId: string, input: { id?: string; name: string; url: string } | { id: string; remove: true }) {
    const { client, userId } = this.editable(roomId, widgets);
    const sendCustomState = client.sendStateEvent as (roomId: string, type: string, content: object, stateKey: string) => Promise<unknown>;
    if ("remove" in input) await sendCustomState.call(client, roomId, widgets, {}, input.id);
    else {
      const id = input.id ?? crypto.randomUUID();
      await sendCustomState.call(client, roomId, widgets, { id, name: input.name.trim(), type: "custom", url: safeUrl(input.url), creatorUserId: userId }, id);
    }
  }

  async profile() {
    const client = this.client();
    const profile = await client.getProfileInfo(client.getSafeUserId());
    return { name: profile.displayname ?? "", avatar: profile.avatar_url };
  }

  async serverSettings(refresh = false) {
    const client = this.client();
    const [versions, capabilities] = await Promise.all([
      client.getVersions(),
      refresh ? client.fetchCapabilities() : client.getCapabilities(),
    ]);
    const supports = (name: string) => capabilities[name]?.enabled !== false;
    return {
      url: client.getHomeserverUrl(),
      versions: versions.versions,
      roomVersions: capabilities["m.room_versions"],
      canChangePassword: supports("m.change_password"),
      canChangeContacts: supports("m.3pid_changes"),
      canChangeName: supports("m.set_displayname"),
      canChangeAvatar: supports("m.set_avatar_url"),
    };
  }

  async setProfile(name: string | undefined, avatar?: File) {
    const client = this.client();
    const url = avatar ? await this.uploadAvatar(client, avatar) : undefined;
    if (url) await client.setAvatarUrl(url);
    if (name !== undefined) {
      await client.setDisplayName(name.trim());
      this.profileChanged(name.trim());
    }
  }

  async removeProfileAvatar() {
    await this.client().setAvatarUrl("");
  }

  async linkedContacts() {
    const { threepids } = await this.client().getThreePids();
    return threepids.map(({ medium, address }) => ({ medium, address }));
  }

  async beginContactVerification(medium: "email" | "msisdn", value: string, country = ""): Promise<ContactVerification> {
    const client = this.client();
    const clientSecret = crypto.randomUUID();
    if (medium === "email") {
      const { sid } = await client.requestAdd3pidEmailToken(value.trim(), clientSecret, 1);
      return { sid, clientSecret };
    }
    const { sid, submit_url } = await client.requestAdd3pidMsisdnToken(country, value.trim(), clientSecret, 1);
    if (!submit_url) throw new Error("This homeserver did not provide a place to confirm the phone code.");
    const submitUrl = new URL(submit_url);
    if (submitUrl.protocol !== "https:" || submitUrl.username || submitUrl.password) {
      throw new Error("This homeserver did not provide a secure place to confirm the phone code.");
    }
    return { sid, clientSecret, submitUrl: submitUrl.href };
  }

  async confirmPhoneCode(verification: ContactVerification, code: string) {
    const { submitUrl, sid, clientSecret } = verification;
    if (!submitUrl) throw new Error("Request a new phone code.");
    const result = await this.client().submitMsisdnTokenOtherUrl(submitUrl, sid, clientSecret, code.trim());
    if (!result.success) throw new Error("The phone code was not accepted.");
  }

  async finishContactVerification({ sid, clientSecret }: ContactVerification, password: string) {
    const client = this.client();
    const request = { sid, client_secret: clientSecret };
    try {
      await client.addThreePidOnly(request);
    } catch (error) {
      const session = passwordChallenge(error);
      if (!session) throw error;
      if (!password) throw new Error("Enter your current Matrix password to finish linking this contact.");
      const auth = { type: "m.login.password", session, identifier: { type: "m.id.user", user: client.getSafeUserId() }, password };
      await client.addThreePidOnly({ ...request, auth });
    }
  }

  async removeLinkedContact(medium: string, address: string) {
    await this.client().deleteThreePid(medium, address);
  }

  async changePassword(current: string, next: string, signOutOtherDevices: boolean) {
    const client = this.client();
    try {
      await client.setPassword({}, next, signOutOtherDevices);
    } catch (error) {
      const session = passwordChallenge(error);
      if (!session) {
        if ((error as { httpStatus?: number } | null)?.httpStatus === 401) {
          throw new Error("This homeserver requires a sign-in method that Delima cannot complete here.");
        }
        throw error;
      }
      await client.setPassword({
        type: "m.login.password", session,
        identifier: { type: "m.id.user", user: client.getSafeUserId() },
        password: current,
      }, next, signOutOtherDevices);
    }
  }

  async pushDestinations() {
    const { pushers } = await this.client().getPushers();
    return pushers.map((pusher) => ({
      appId: pusher.app_id,
      pushKey: pusher.pushkey,
      name: pusher.app_display_name || pusher.app_id,
      device: pusher.device_display_name,
    }));
  }

  async removePushDestination(appId: string, pushKey: string) {
    await this.client().removePusher(pushKey, appId);
  }

  async devices() {
    const client = this.client();
    const { devices } = await client.getDevices();
    return devices.map((device) => ({
      id: device.device_id, name: device.display_name ?? device.device_id, lastSeen: device.last_seen_ts,
      current: client.getDeviceId() === device.device_id,
    }));
  }

  canVerifyContact(roomId: string, contact: string) {
    const client = this.client();
    const room = client.getRoom(roomId);
    return Boolean(client.getCrypto() && room?.getJoinedMemberCount() === 2 &&
      room.getMember(contact)?.membership === "join" && client.getUserId() !== contact);
  }

  async startVerification(contact?: { roomId: string; userId: string }) {
    const client = this.client();
    const crypto = client.getCrypto();
    if (!crypto) throw new Error("Device verification is unavailable.");
    if (contact && !this.canVerifyContact(contact.roomId, contact.userId)) throw new Error("Open a direct chat with this person to verify them.");
    if (contact) this.joined(contact.roomId);
    const userId = client.getSafeUserId();
    const existing = contact ? crypto.findVerificationRequestDMInProgress(contact.roomId, contact.userId)
      : crypto.getVerificationRequestsToDeviceInProgress(userId).find((request) => request.pending);
    const request = existing ?? await (contact ? crypto.requestVerificationDM(contact.userId, contact.roomId) : crypto.requestOwnUserVerification());
    if (!request.initiatedByMe && request.phase === VerificationPhase.Requested) await request.accept();
    return new WorkspaceVerification(request);
  }

  async renameDevice(id: string, name: string) {
    await this.client().setDeviceDetails(id, { display_name: name.trim() });
  }

  async signOutDevice(id: string, password?: string) {
    const client = this.client();
    if (id === client.getDeviceId()) throw new Error("Use Delima’s Sign out button for this session.");
    try { await client.deleteDevice(id); }
    catch (error) {
      const response = error as { data?: { session?: string; flows?: { stages: string[] }[] } };
      const session = response.data?.session;
      if (!session || !response.data?.flows?.some(({ stages }) => stages.length === 1 && stages[0] === "m.login.password")) throw error;
      if (!password) throw new Error("Enter your Matrix password to sign out this device.");
      await client.deleteDevice(id, { type: "m.login.password", session, identifier: { type: "m.id.user", user: client.getSafeUserId() }, password });
    }
  }

  async keywords() {
    const rules = await this.client().getPushRules();
    return (rules.global.content ?? []).filter((rule) => !rule.default && typeof rule.pattern === "string")
      .map((rule) => ({ id: rule.rule_id, pattern: rule.pattern!, enabled: rule.enabled }));
  }

  async accountNotificationRules() {
    // The SDK adds fallback rules locally. Only the homeserver's rules are editable.
    const rules = await this.client().http.authedRequest<IPushRules>("GET" as Method.Get, "/pushrules/");
    const labels: Readonly<Record<string, string>> = {
      ".m.rule.is_user_mention": "Direct mentions",
      ".m.rule.is_room_mention": "Room mentions",
      ".m.rule.invite_for_me": "Invitations",
      ".m.rule.call": "Incoming calls",
      ".m.rule.message": "Messages",
      ".m.rule.encrypted": "Encrypted messages",
    };
    return Object.values(PushRuleKind).flatMap((kind) =>
      (rules.global[kind] ?? []).map((rule) => ({
        id: rule.rule_id, kind, name: Object.hasOwn(labels, rule.rule_id) ? labels[rule.rule_id] : rule.pattern ?? rule.rule_id,
        enabled: rule.enabled, actions: rule.actions,
      })));
  }

  async setAccountNotificationRule(kind: PushRuleKind, id: string, enabled: boolean) {
    await this.client().setPushRuleEnabled("global", kind, id, enabled);
  }

  async setAccountNotificationActions(kind: PushRuleKind, id: string, actions: PushRuleAction[], notify: boolean) {
    const tweaks = actions.filter((action) => typeof action === "object");
    await this.client().setPushRuleActions("global", kind, id, notify
      ? [PushRuleActionName.Notify, ...tweaks]
      : [PushRuleActionName.DontNotify, ...tweaks]);
  }

  async addKeyword(pattern: string) {
    const key = pattern.trim();
    if (!key || key.length > 100) throw new Error("Enter a keyword up to 100 characters.");
    await this.client().addPushRule("global", PushRuleKind.ContentSpecific, crypto.randomUUID(), {
      pattern: key, actions: [PushRuleActionName.Notify, { set_tweak: TweakName.Highlight, value: true }],
    });
  }

  async removeKeyword(id: string) {
    await this.client().deletePushRule("global", PushRuleKind.ContentSpecific, id);
  }
}
