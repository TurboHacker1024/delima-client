import { expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from "@/src/domain/notification-rules";
import type { Conversation, TimelineMessage } from "@/src/domain/models";
import type { MatrixSession } from "@/src/services/matrix-service";
import type { BrowserNotificationService } from "@/src/services/notification-service";

it("delivers mentions in muted rooms and all messages when unmuted, even while the server rule is stale", () => {
  const controller = new DelimaController();
  const internal = controller as unknown as {
    session: MatrixSession;
    conversations: Conversation[];
    notificationEnabled: boolean;
    notificationPreferences: NotificationPreferences;
    notificationService: BrowserNotificationService;
    notifyForMessages(roomId: string, messages: readonly TimelineMessage[]): void;
  };
  internal.session = { id: "notification-session", serverUrl: "https://example.test", userId: "@me:example.test", deviceId: "TEST", accessToken: "test", createdAt: 1, lastUsedAt: 1 };
  internal.notificationEnabled = true;
  internal.conversations = [{ id: "!room:test", name: "Room", participantNames: [], membership: "joined", isEncrypted: false, isMuted: true, unreadCount: 0, mentionCount: 0, hasDraft: false, hasFailedSend: false }];
  const show = vi.spyOn(internal.notificationService, "show").mockReturnValue({ shouldNotify: true, reason: "allowed" });
  const makeMessage = (id: string, isHighlight: boolean): TimelineMessage => ({ id, eventId: id, roomId: "!room:test", senderId: "@other:test", senderName: "Other", timestamp: 1, kind: "text", body: "hello", deliveryState: "sent", sendAttempt: 1, isEdited: false, isHighlight, isNotifiable: false });
  const messages = [makeMessage("$ordinary", false), makeMessage("$mention", true)];
  internal.notificationPreferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, roomModes: { "!room:test": "mentions" } };
  internal.notifyForMessages("!room:test", messages);
  expect(show).toHaveBeenCalledTimes(1);
  expect(show.mock.calls[0][0].eventId).toBe("$mention");
  show.mockClear();
  internal.notificationPreferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, roomModes: { "!room:test": "all" } };
  internal.notifyForMessages("!room:test", messages);
  expect(show.mock.calls.map(([candidate]) => candidate.eventId)).toEqual(["$ordinary", "$mention"]);
  show.mockClear();
  internal.notificationPreferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, roomModes: {} };
  internal.notifyForMessages("!room:test", messages);
  expect(show.mock.calls.map(([candidate]) => candidate.eventId)).toEqual(["$mention"]);
});

it("rolls back the room preference if the homeserver rejects the change", async () => {
  const controller = new DelimaController();
  const change = vi.fn().mockRejectedValue(new Error("server unavailable"));
  const internal = controller as unknown as {
    gateway: { setRoomNotificationMode: typeof change; cryptoState: string };
    notificationPreferences: NotificationPreferences;
  };
  internal.gateway = { setRoomNotificationMode: change, cryptoState: "ready" };
  internal.notificationPreferences = structuredClone(DEFAULT_NOTIFICATION_PREFERENCES);
  await expect(controller.actions.onRoomNotificationModeChange!("!room:test", "mentions")).rejects.toThrow("server unavailable");
  expect(change).toHaveBeenCalledWith("!room:test", "mentions");
  expect(internal.notificationPreferences.roomModes["!room:test"]).toBeUndefined();
});


it("clears live Activity unread markers through the room's read receipt", () => {
  const controller = new DelimaController();
  const internal = controller as unknown as {
    conversations: Conversation[];
    timelines: Map<string, TimelineMessage[]>;
    liveActivity: Map<string, { id: string; kind: "message"; title: string; conversationId: string; messageId: string; isUnread: boolean }>;
    activityFor(): Array<{ id: string; isUnread?: boolean }>;
  };
  const roomId = "!room:test";
  const message = (id: string): TimelineMessage => ({ id, eventId: id, roomId, senderId: "@other:test", senderName: "Other", timestamp: 1, kind: "text", body: "hello", deliveryState: "sent", sendAttempt: 1, isEdited: false, isHighlight: false });
  internal.conversations = [{ id: roomId, name: "Room", participantNames: [], membership: "joined", isEncrypted: false, isMuted: false, unreadCount: 1, mentionCount: 0, hasDraft: false, hasFailedSend: false, readMarkerEventId: "$two" }];
  internal.timelines.set(roomId, [message("$one"), message("$two"), message("$three")]);
  for (const id of ["$one", "$two", "$three"]) {
    internal.liveActivity.set(id, { id, kind: "message", title: "New message", conversationId: roomId, messageId: id, isUnread: true });
  }
  const activity = internal.activityFor();
  expect(activity.map(({ id, isUnread }) => [id, isUnread])).toEqual([
    ["$one", false], ["$two", false], ["$three", true],
  ]);
  internal.timelines.set(roomId, [message("$three")]);
  expect(internal.activityFor().map(({ id, isUnread }) => [id, isUnread])).toEqual([
    ["$one", false], ["$two", false], ["$three", true],
  ]);
});
