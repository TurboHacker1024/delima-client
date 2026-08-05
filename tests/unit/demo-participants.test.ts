import { afterEach, describe, expect, it } from "vitest";
import { createDemoWorkspace } from "../../src/application/demo-workspace";
import { RelayController } from "../../src/application/relay-controller";
import { useRelayStore } from "../../src/application/relay-store";
import type { MatrixSession } from "../../src/services/matrix-service";

interface DemoControllerInternals {
  session: MatrixSession | null;
  demoSession: boolean;
}

const demoSession: MatrixSession = {
  id: "demo:participant-test",
  serverUrl: "https://demo.relay.local",
  userId: "@alex:relay.local",
  deviceId: "RELAYDEMO",
  accessToken: "demo-token",
  createdAt: 1,
  lastUsedAt: 1,
};

afterEach(() => {
  useRelayStore.getState().signOut("light");
});

describe("demo participant metadata", () => {
  it("provides complete rosters for every demo room at or below ten members", () => {
    const fixture = createDemoWorkspace(1_000_000);

    for (const detail of Object.values(fixture.conversationDetails)) {
      if (detail.participantCount === undefined || detail.participantCount > 10) {
        continue;
      }
      expect(detail.membersComplete, detail.name).toBe(true);
      expect(detail.participantNames, detail.name).toHaveLength(
        detail.participantCount - (detail.isReadOnly ? 0 : 1),
      );
    }

    expect(
      fixture.conversationDetails["!launch:relay.local"],
    ).toMatchObject({
      participantCount: 11,
      membersComplete: false,
    });
  });

  it("keeps newly created and invited demo-room roster metadata coherent", async () => {
    const fixture = createDemoWorkspace(1_000_000);
    useRelayStore.getState().startWorkspace({
      ...fixture,
      connection: { state: "connected" },
    });
    const controller = new RelayController();
    const internal = controller as unknown as DemoControllerInternals;
    internal.session = demoSession;
    internal.demoSession = true;

    const roomId = await controller.actions.onCreateConversation!({
      direct: false,
      encrypted: true,
      inviteUserIds: [
        "@maya:relay.local",
        "@theo:relay.local",
        "@priya:relay.local",
        "@jordan:relay.local",
        "@marcus:relay.local",
      ],
      name: "Small demo team",
    });

    expect(useRelayStore.getState().conversationDetails[roomId]).toMatchObject({
      participantCount: 6,
      participantNames: [
        "Maya Chen",
        "Theo Brooks",
        "Priya Shah",
        "Jordan Lee",
        "Marcus Webb",
      ],
      membersComplete: true,
      participantSummary: "6 participants",
    });

    await controller.actions.onInviteUser!(roomId, "@taylor:relay.local");

    expect(useRelayStore.getState().conversationDetails[roomId]).toMatchObject({
      participantCount: 7,
      participantNames: [
        "Maya Chen",
        "Theo Brooks",
        "Priya Shah",
        "Jordan Lee",
        "Marcus Webb",
        "taylor",
      ],
      membersComplete: true,
      participantSummary: "7 participants",
    });
  });
});
