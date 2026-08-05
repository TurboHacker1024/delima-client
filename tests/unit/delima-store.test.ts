import { beforeEach, describe, expect, it } from "vitest";
import { useDelimaStore } from "@/src/application/delima-store";

const settings = {
  notifications: {
    supported: true,
    permission: "default" as const,
    enabled: false,
  },
  security: {
    encryptedMessagingAvailable: true,
    deviceVerificationAvailable: false,
    secureHistoryRecoveryAvailable: false,
  },
};

describe("delima application store", () => {
  beforeEach(() => {
    useDelimaStore.getState().signOut("system");
    useDelimaStore.getState().startWorkspace({
      profile: { displayName: "Alex", accountAddress: "@alex:example.org" },
      conversations: [
        { id: "one", name: "One" },
        { id: "two", name: "Two" },
      ],
      conversationDetails: {
        one: { id: "one", name: "One", messages: [] },
        two: { id: "two", name: "Two", messages: [] },
      },
      settings,
    });
  });

  it("preserves one draft per conversation while switching", () => {
    useDelimaStore.getState().setDraft("one", "First draft");
    useDelimaStore.getState().openConversation("two");
    useDelimaStore.getState().setDraft("two", "Second draft");
    useDelimaStore.getState().openConversation("one");

    const state = useDelimaStore.getState();
    expect(state.view.mode).toBe("app");
    if (state.view.mode !== "app") return;
    expect(state.view.activeConversation?.draft).toBe("First draft");
    expect(state.conversationDetails.two?.draft).toBe("Second draft");
  });

  it("deduplicates an optimistic event by stable id", () => {
    const message = {
      id: "local:txn-1",
      senderId: "@alex:example.org",
      senderName: "Alex",
      body: "Hello",
      timestamp: 1,
      status: "sending" as const,
    };
    useDelimaStore.getState().appendMessage("one", message);
    useDelimaStore.getState().appendMessage("one", message);

    expect(useDelimaStore.getState().conversationDetails.one?.messages).toHaveLength(1);
  });

  it("updates one conversation without reordering or rebuilding unrelated details", () => {
    const before = useDelimaStore.getState();
    const untouchedSummary =
      before.view.mode === "app" ? before.view.conversations[1] : undefined;
    const untouchedDetail = before.conversationDetails.two;

    useDelimaStore.getState().upsertConversationData(
      { id: "one", name: "One", preview: "Newest message" },
      {
        id: "one",
        name: "One",
        messages: [
          {
            id: "$new",
            senderId: "@sam:example.org",
            senderName: "Sam",
            body: "Newest message",
            timestamp: 2,
          },
        ],
      },
      [],
    );

    const after = useDelimaStore.getState();
    expect(after.view.mode).toBe("app");
    if (after.view.mode !== "app") return;
    expect(after.view.conversations.map(({ id }) => id)).toEqual(["one", "two"]);
    expect(after.view.conversations[1]).toBe(untouchedSummary);
    expect(after.conversationDetails.two).toBe(untouchedDetail);
    expect(after.view.activeConversation?.messages[0]?.id).toBe("$new");
  });
});
