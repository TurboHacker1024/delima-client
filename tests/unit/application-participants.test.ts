import { describe, expect, it } from "vitest";
import type { Conversation } from "../../src/domain/models";
import {
  buildConversationView,
  conversationToListItem,
} from "../../src/application/mappers";

function conversation(
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id: "!team:example.org",
    name: "Project team",
    participantNames: [],
    membership: "joined",
    isEncrypted: true,
    isMuted: false,
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

describe("participant presentation", () => {
  it("uses the authoritative count while a lazy member list is incomplete", () => {
    const partial = conversation({
      participantCount: 6,
      membersComplete: false,
      participantNames: ["Ada", "Grace"],
    });

    expect(buildConversationView(partial, [], "@me:example.org")).toMatchObject({
      participantCount: 6,
      participantNames: ["Ada", "Grace"],
      membersComplete: false,
      participantSummary: "6 participants",
      statusText: "6 participants",
    });
    expect(conversationToListItem(partial).kind).toBe("group");
  });

  it("retains every small-room peer while keeping a six-person header compact", () => {
    const names = ["Ada", "Grace", "Linus", "Margaret", "Alan"];
    const complete = conversation({
      participantCount: 6,
      membersComplete: true,
      participantNames: names,
    });

    const view = buildConversationView(complete, [], "@me:example.org");

    expect(view.statusText).toBe("6 participants");
    expect(view.participantNames).toEqual(names);
    expect(view.participantSummary).toBe("6 participants");
  });

  it("shows short complete rosters in the header", () => {
    const names = ["Ada", "Grace", "Linus", "Margaret"];
    const complete = conversation({
      participantCount: 5,
      membersComplete: true,
      participantNames: names,
    });

    expect(
      buildConversationView(complete, [], "@me:example.org").statusText,
    ).toBe(names.join(", "));
  });

  it("keeps a complete large-room roster collapsed to its truthful count", () => {
    const names = Array.from({ length: 10 }, (_, index) => `Member ${index + 1}`);
    const large = conversation({
      participantCount: 11,
      membersComplete: true,
      participantNames: names,
    });

    expect(buildConversationView(large, [], "@me:example.org").statusText).toBe(
      "11 participants",
    );
  });

  it("does not invent an exact count from a partial legacy participant list", () => {
    const legacy = conversation({
      participantNames: ["Ada", "Grace"],
    });

    expect(buildConversationView(legacy, [], "@me:example.org")).toMatchObject({
      participantSummary: "Participants loading…",
      statusText: "Participants loading…",
    });
  });

  it("uses a non-loading current-member summary for archived rooms", () => {
    const archived = conversation({
      membership: "left",
      participantCount: 3,
      participantNames: ["Ada", "Grace", "Linus"],
      membersComplete: true,
    });

    expect(
      buildConversationView(archived, [], "@me:example.org"),
    ).toMatchObject({
      participantSummary: "3 current participants",
      participantNames: ["Ada", "Grace", "Linus"],
      membersComplete: true,
      statusText: "Archived conversation · Read only",
      isReadOnly: true,
    });
  });

  it("never claims an archived legacy roster is still loading", () => {
    const archived = conversation({
      membership: "left",
      participantNames: ["Ada"],
    });

    expect(
      buildConversationView(archived, [], "@me:example.org")
        .participantSummary,
    ).toBe("Archived participants unavailable");
  });
});
