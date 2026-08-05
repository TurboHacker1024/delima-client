import { afterEach, describe, expect, it, vi } from "vitest";
import { DelimaController } from "@/src/application/delima-controller";
import { useDelimaStore } from "@/src/application/delima-store";
import type { MatrixSession } from "@/src/services/matrix-service";

const demoSession: MatrixSession = {
  id: "demo:alex",
  serverUrl: "https://matrix.example.com",
  userId: "@alex:delima.local",
  deviceId: "DELIMADEMO",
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
  useDelimaStore.getState().signOut();
});

describe("controlled demo workspace", () => {
  it("starts after presence and Teams-style receipt projection are added", async () => {
    const controller = new DelimaController();
    await expect(
      (controller as unknown as { startDemoWorkspace(session: unknown): Promise<void> })
        .startDemoWorkspace(demoSession),
    ).resolves.toBeUndefined();

    const view = useDelimaStore.getState().view;
    expect(view).toMatchObject({ mode: "app" });
    if (view.mode !== "app") throw new Error("Expected demo workspace");
    expect(view.conversations.find((conversation) => conversation.name === "Jordan Lee")).toMatchObject({
      presence: "available",
    });
    expect(
      useDelimaStore.getState().conversationDetails["!jordan:delima.local"]?.messages[0]?.readBy,
    ).toEqual([{ userId: "@jordan:delima.local", name: "Jordan Lee" }]);
    expect(
      view.activity.find(
        (item) =>
          item.kind === "invitation" &&
          item.conversationId === "!research:delima.local",
      ),
    ).toBeDefined();
    controller.dispose();
  });

  it("keeps the full demo workspace when a person is blocked or unblocked", async () => {
    const controller = new DelimaController();
    const internal = controller as unknown as DemoControllerInternals;
    internal.session = demoSession;
    internal.initializeSearchIndex = vi.fn(async () => undefined);
    await internal.startDemoWorkspace(demoSession);

    const initialView = useDelimaStore.getState().view;
    if (initialView.mode !== "app") throw new Error("Expected demo workspace");
    const initialConversationIds = initialView.conversations
      .map(({ id }) => id)
      .sort();
    expect(initialConversationIds.length).toBeGreaterThan(1);

    await controller.actions.onSetUserBlocked!("@jordan:delima.local", true);

    const blockedView = useDelimaStore.getState().view;
    if (blockedView.mode !== "app") throw new Error("Expected demo workspace");
    expect(blockedView.conversations.map(({ id }) => id).sort()).toEqual(
      initialConversationIds,
    );
    expect(blockedView.settings.security.blockedUserIds).toEqual([
      "@jordan:delima.local",
    ]);
    expect(
      useDelimaStore.getState().conversationDetails["!jordan:delima.local"],
    ).toMatchObject({
      blockedParticipantIds: ["@jordan:delima.local"],
      isBlockedDirect: true,
    });

    await controller.actions.onSetUserBlocked!("@jordan:delima.local", false);

    const unblockedView = useDelimaStore.getState().view;
    if (unblockedView.mode !== "app") throw new Error("Expected demo workspace");
    expect(unblockedView.conversations.map(({ id }) => id).sort()).toEqual(
      initialConversationIds,
    );
    expect(unblockedView.settings.security.blockedUserIds).toEqual([]);
    controller.dispose();
  });
});
