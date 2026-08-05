import { afterEach, describe, expect, it, vi } from "vitest";
import { RelayController } from "@/src/application/relay-controller";
import { useRelayStore } from "@/src/application/relay-store";
import type { MatrixSession } from "@/src/services/matrix-service";

const demoSession: MatrixSession = {
  id: "demo:alex",
  serverUrl: "https://matrix.example.com",
  userId: "@alex:relay.local",
  deviceId: "RELAYDEMO",
  accessToken: "demo-token",
  createdAt: 1,
  lastUsedAt: 1,
};

interface DemoControllerInternals {
  session: MatrixSession | null;
  startDemoWorkspace(session: MatrixSession): Promise<void>;
  initializeSearchIndex(session: MatrixSession): Promise<void>;
}

afterEach(() => {
  useRelayStore.getState().signOut();
});

describe("controlled demo workspace", () => {
  it("starts after presence and Teams-style receipt projection are added", async () => {
    const controller = new RelayController();
    await expect(
      (controller as unknown as { startDemoWorkspace(session: unknown): Promise<void> })
        .startDemoWorkspace(demoSession),
    ).resolves.toBeUndefined();

    const view = useRelayStore.getState().view;
    expect(view).toMatchObject({ mode: "app" });
    if (view.mode !== "app") throw new Error("Expected demo workspace");
    expect(view.conversations.find((conversation) => conversation.name === "Jordan Lee")).toMatchObject({
      presence: "available",
    });
    expect(
      useRelayStore.getState().conversationDetails["!jordan:relay.local"]?.messages[0]?.readBy,
    ).toEqual([{ userId: "@jordan:relay.local", name: "Jordan Lee" }]);
    expect(
      view.activity.find(
        (item) =>
          item.kind === "invitation" &&
          item.conversationId === "!research:relay.local",
      ),
    ).toBeDefined();
    controller.dispose();
  });

  it("keeps the full demo workspace when a person is blocked or unblocked", async () => {
    const controller = new RelayController();
    const internal = controller as unknown as DemoControllerInternals;
    internal.session = demoSession;
    internal.initializeSearchIndex = vi.fn(async () => undefined);
    await internal.startDemoWorkspace(demoSession);

    const initialView = useRelayStore.getState().view;
    if (initialView.mode !== "app") throw new Error("Expected demo workspace");
    const initialConversationIds = initialView.conversations
      .map(({ id }) => id)
      .sort();
    expect(initialConversationIds.length).toBeGreaterThan(1);

    await controller.actions.onSetUserBlocked!("@jordan:relay.local", true);

    const blockedView = useRelayStore.getState().view;
    if (blockedView.mode !== "app") throw new Error("Expected demo workspace");
    expect(blockedView.conversations.map(({ id }) => id).sort()).toEqual(
      initialConversationIds,
    );
    expect(blockedView.settings.security.blockedUserIds).toEqual([
      "@jordan:relay.local",
    ]);
    expect(
      useRelayStore.getState().conversationDetails["!jordan:relay.local"],
    ).toMatchObject({
      blockedParticipantIds: ["@jordan:relay.local"],
      isBlockedDirect: true,
    });

    await controller.actions.onSetUserBlocked!("@jordan:relay.local", false);

    const unblockedView = useRelayStore.getState().view;
    if (unblockedView.mode !== "app") throw new Error("Expected demo workspace");
    expect(unblockedView.conversations.map(({ id }) => id).sort()).toEqual(
      initialConversationIds,
    );
    expect(unblockedView.settings.security.blockedUserIds).toEqual([]);
    controller.dispose();
  });
});
