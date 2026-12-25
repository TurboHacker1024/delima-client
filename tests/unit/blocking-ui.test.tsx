import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../../src/domain/models";
import { buildConversationView } from "../../src/application/mappers";
import { DelimaApp } from "../../src/ui";
import { SettingsView } from "../../src/ui/SettingsView";
import type {
  ConversationViewModel,
  DelimaActions,
  DelimaSignedInViewModel,
} from "../../src/ui/types";

const BLOCKED_USER_ID = "@blocked:example.org";

function actions(overrides: Partial<DelimaActions> = {}): DelimaActions {
  return {
    onLogin: vi.fn(),
    onLogout: vi.fn(),
    onNavigate: vi.fn(),
    onOpenConversation: vi.fn(),
    onDraftChange: vi.fn(),
    onSendMessage: vi.fn(),
    onRetryMessage: vi.fn(),
    onThemeChange: vi.fn(),
    ...overrides,
  };
}

function signedInView(
  conversation: ConversationViewModel,
): DelimaSignedInViewModel {
  return {
    mode: "app",
    section: "chat",
    theme: "light",
    connection: { state: "connected" },
    profile: {
      displayName: "Alex",
      accountAddress: "@alex:example.org",
    },
    conversations: [{
      id: conversation.id,
      name: conversation.name,
      kind: conversation.participantCount === 2 ? "direct" : "group",
    }],
    activeConversationId: conversation.id,
    activeConversation: conversation,
    activity: [],
    settings: {
      notifications: { supported: false, permission: "denied", enabled: false },
      security: {
        encryptedMessagingAvailable: true,
        deviceVerificationAvailable: false,
        secureHistoryRecoveryAvailable: false,
        blockedUserIds: [BLOCKED_USER_ID],
      },
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (handle: number) =>
    window.clearTimeout(handle));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("blocking privacy UI", () => {
  it("validates exact Matrix IDs and wires block and unblock from Settings", async () => {
    const onSetUserBlocked = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsView
        initialPage="privacy"
        settings={{
          notifications: { supported: false, permission: "denied", enabled: false },
          security: {
            encryptedMessagingAvailable: true,
            deviceVerificationAvailable: false,
            secureHistoryRecoveryAvailable: false,
            blockedUserIds: [BLOCKED_USER_ID],
          },
        }}
        theme="light"
        currentUserId="@alex:example.org"
        onThemeChange={vi.fn()}
        onSetUserBlocked={onSetUserBlocked}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Privacy" }));
    const input = screen.getByRole("textbox", { name: "Matrix account address" });
    fireEvent.change(input, { target: { value: "not-an-id" } });
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a complete Matrix account address",
    );
    expect(onSetUserBlocked).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "  @new:example.org  " } });
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(() =>
      expect(onSetUserBlocked).toHaveBeenCalledWith("@new:example.org", true),
    );
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: `Unblock ${BLOCKED_USER_ID}` }));
    await waitFor(() =>
      expect(onSetUserBlocked).toHaveBeenCalledWith(BLOCKED_USER_ID, false),
    );
    expect(screen.getByText(/Blocking someone does not hide your status/u)).toHaveTextContent("They may still see your presence and profile");
  });

  it("makes a blocked direct chat non-interactive and offers a precise unblock", async () => {
    const onSetUserBlocked = vi.fn().mockResolvedValue(undefined);
    const conversation: ConversationViewModel = {
      id: "!direct:example.org",
      name: "Blocked person",
      participantCount: 2,
      participantSummary: "2 participants",
      blockedParticipantIds: [BLOCKED_USER_ID],
      isBlockedDirect: true,
      messages: [{
        id: "$mine",
        senderId: "@alex:example.org",
        senderName: "Alex",
        body: "Earlier message",
        timestamp: 1,
        isOwn: true,
        status: "failed",
        canReply: true,
        canEdit: true,
        canDelete: true,
        canReact: true,
      }],
      timelineState: "ready",
      historyState: "complete",
    };

    render(
      <DelimaApp
        view={signedInView(conversation)}
        actions={actions({
          onSetUserBlocked,
          onEditMessage: vi.fn(),
          onDeleteMessage: vi.fn(),
          onToggleReaction: vi.fn(),
        })}
      />,
    );

    expect(screen.getAllByText("You blocked this person").length).toBeGreaterThan(0);
    expect(screen.queryByRole("textbox", { name: "Message Blocked person" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add reaction" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Conversation details" }));
    fireEvent.click(screen.getByRole("button", { name: `Unblock ${BLOCKED_USER_ID}` }));
    await waitFor(() =>
      expect(onSetUserBlocked).toHaveBeenCalledWith(BLOCKED_USER_ID, false),
    );
  });

  it("warns before posting in a group that contains a blocked person", () => {
    render(
      <DelimaApp
        view={signedInView({
          id: "!group:example.org",
          name: "Project group",
          participantCount: 5,
          participantSummary: "5 participants",
          blockedParticipantIds: [BLOCKED_USER_ID],
          isBlockedDirect: false,
          messages: [],
          timelineState: "ready",
          historyState: "complete",
          draft: "",
        })}
        actions={actions()}
      />,
    );

    expect(screen.getByText("A blocked person is in this conversation.")).toBeInTheDocument();
    expect(screen.getByText(/they may still see messages you send here/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message Project group" })).toBeEnabled();
  });
});

describe("blocking mapper projection", () => {
  it("marks only joined two-person rooms as blocked direct chats", () => {
    const conversation: Conversation = {
      id: "!direct:example.org",
      name: "Blocked person",
      participantCount: 2,
      participantNames: [],
      blockedParticipantIds: [BLOCKED_USER_ID],
      membership: "joined",
      isEncrypted: true,
      isMuted: false,
      unreadCount: 0,
      mentionCount: 0,
      hasDraft: false,
      hasFailedSend: false,
    };

    expect(buildConversationView(conversation, [], "@alex:example.org")).toMatchObject({
      blockedParticipantIds: [BLOCKED_USER_ID],
      isBlockedDirect: true,
    });
    expect(buildConversationView(
      { ...conversation, participantCount: 3 },
      [],
      "@alex:example.org",
    ).isBlockedDirect).toBe(false);
  });

  it("pauses an unresolved two-person room until blocked membership is known", () => {
    const conversation: Conversation = {
      id: "!pending:example.org",
      name: "Loading person",
      participantCount: 2,
      participantNames: [],
      blockedMembershipUnknown: true,
      membership: "joined",
      isEncrypted: true,
      isMuted: false,
      unreadCount: 0,
      mentionCount: 0,
      hasDraft: false,
      hasFailedSend: false,
    };

    expect(
      buildConversationView(conversation, [], "@alex:example.org"),
    ).toMatchObject({
      isBlockedDirect: false,
      isBlockVerificationPending: true,
    });
  });
});
