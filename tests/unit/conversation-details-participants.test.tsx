import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationDetailsDialog } from "../../src/ui/ConversationDetailsDialog";
import type { ConversationViewModel } from "../../src/ui/types";

function conversation(
  overrides: Partial<ConversationViewModel> = {},
): ConversationViewModel {
  return {
    id: "!team:example.org",
    name: "Project team",
    messages: [],
    participantSummary: "6 participants",
    ...overrides,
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

describe("conversation participant details", () => {
  it("lists You and every peer in a fully loaded small room", () => {
    const names = ["Ada", "Grace", "Linus", "Margaret", "Alan"];
    render(
      <ConversationDetailsDialog
        conversation={conversation({
          participantCount: 6,
          participantNames: names,
          membersComplete: true,
        })}
        notificationMode="default"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Participants (6)" })).toBeInTheDocument();
    const list = screen.getByRole("list", {
      name: "Participants in Project team",
    });
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
    expect(within(list).getByText("You")).toBeInTheDocument();
    for (const name of names) {
      expect(within(list).getByText(name)).toBeInTheDocument();
    }
  });

  it("shows only the truthful count while small-room names are incomplete", () => {
    render(
      <ConversationDetailsDialog
        conversation={conversation({
          participantCount: 6,
          participantNames: ["Ada", "Grace"],
          membersComplete: false,
        })}
        notificationMode="default"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Participants (6)" })).toBeInTheDocument();
    expect(screen.getAllByText("6 participants")).toHaveLength(2);
    expect(screen.getByText("Delima is loading the member names for this conversation.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Participants in Project team" })).toBeNull();
    expect(screen.queryByText("Ada")).toBeNull();
  });

  it("keeps large-room member names collapsed", () => {
    render(
      <ConversationDetailsDialog
        conversation={conversation({
          participantCount: 18,
          participantSummary: "18 participants",
          participantNames: [],
          membersComplete: false,
        })}
        notificationMode="default"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getAllByText("18 participants")).toHaveLength(2);
    expect(screen.getByText("Member names stay collapsed to keep large conversations fast.")).toBeInTheDocument();
  });

  it("lists current archived members without adding the departed account", () => {
    render(
      <ConversationDetailsDialog
        conversation={conversation({
          isReadOnly: true,
          participantCount: 3,
          participantSummary: "3 current participants",
          participantNames: ["Ada", "Grace", "Linus"],
          membersComplete: true,
        })}
        notificationMode="default"
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Current participants (3)" }),
    ).toBeInTheDocument();
    const list = screen.getByRole("list", {
      name: "Participants in Project team",
    });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).queryByText("You")).toBeNull();
    expect(within(list).getByText("Ada")).toBeInTheDocument();
  });

  it("uses truthful non-loading copy when archived participant data is unavailable", () => {
    render(
      <ConversationDetailsDialog
        conversation={conversation({
          isReadOnly: true,
          participantCount: undefined,
          participantSummary: "Archived participants unavailable",
          participantNames: [],
          membersComplete: false,
        })}
        notificationMode="default"
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Archived participants" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Archived participants unavailable"),
    ).toHaveLength(2);
    expect(screen.queryByText(/loading/i)).toBeNull();
    expect(
      screen.getByText("Member names aren’t expanded for archived conversations."),
    ).toBeInTheDocument();
  });
});
