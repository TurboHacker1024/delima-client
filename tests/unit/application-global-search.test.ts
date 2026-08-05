import { describe, expect, it } from "vitest";
import type { Conversation, TimelineMessage } from "../../src/domain/models";
import {
  decodeGlobalSearchCursor,
  encodeGlobalSearchCursor,
  timelineMessagesToSearchDocuments,
} from "../../src/application/global-search";

const conversation: Conversation = {
  id: "!room:example.test",
  name: "Product",
  participantNames: ["Alice"],
  membership: "joined",
  isEncrypted: true,
  isMuted: false,
  unreadCount: 0,
  mentionCount: 0,
  hasDraft: false,
  hasFailedSend: false,
};

function message(
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id: "$event",
    eventId: "$event",
    roomId: conversation.id,
    senderId: "@alice:example.test",
    senderName: "Alice",
    timestamp: 100,
    kind: "text",
    body: "Roadmap https://delima.example/plan.",
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

describe("application global search helpers", () => {
  it("indexes only canonical displayable events and classifies links and files", () => {
    const documents = timelineMessagesToSearchDocuments(conversation, [
      message(),
      message({
        id: "local",
        eventId: undefined,
        body: "Still sending",
        deliveryState: "sending",
      }),
      message({
        id: "$file",
        eventId: "$file",
        kind: "file",
        body: "Quarterly report",
        attachment: {
          kind: "file",
          name: "report.pdf",
          mimeType: "application/pdf",
        },
      }),
      message({
        id: "$redacted",
        eventId: "$redacted",
        kind: "redacted",
        body: undefined,
      }),
    ]);

    expect(documents).toHaveLength(2);
    expect(documents[0]).toMatchObject({
      id: "$event",
      kind: "link",
      url: "https://delima.example/plan",
      encrypted: true,
    });
    expect(documents[1]).toMatchObject({
      id: "$file",
      kind: "file",
      attachmentName: "report.pdf",
      mimeType: "application/pdf",
    });
  });

  it("round-trips an opaque pagination cursor and rejects unrelated values", () => {
    const cursor = encodeGlobalSearchCursor({
      localOffset: 24,
      localExhausted: true,
      serverToken: "server/+token",
      serverExhausted: true,
      publicRoomToken: "public token",
      publicRoomExhausted: true,
    });
    expect(decodeGlobalSearchCursor(cursor)).toEqual({
      localOffset: 24,
      localExhausted: true,
      serverToken: "server/+token",
      serverExhausted: true,
      publicRoomToken: "public token",
      publicRoomExhausted: true,
    });
    expect(decodeGlobalSearchCursor("not-delima")).toEqual({});
  });
});
