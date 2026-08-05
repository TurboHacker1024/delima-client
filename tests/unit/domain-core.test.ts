import { describe, expect, it } from "vitest";
import {
  NotificationLedger,
  calculateAnchoredScrollTop,
  calculatePrependScrollTop,
  calculateReconnectDelay,
  calculateUnreadState,
  createOptimisticMessage,
  decideNotification,
  decideReadReceipt,
  decideTimelineFollow,
  deduplicateActivityItems,
  filterConversations,
  initialConnectionState,
  mapKeyboardShortcut,
  markMessageFailed,
  mergeConversationCacheSnapshot,
  mergeConversationList,
  mergePreparedConversationSnapshot,
  normalizeServerUrl,
  prepareMessageRetry,
  reconcileTimeline,
  searchConversations,
  selectLatestReceiptCandidate,
  sortConversations,
  transitionConnectionState,
  type ActivityItem,
  type Conversation,
  type TimelineMessage,
} from "../../src/domain";

function conversation(
  id: string,
  name: string,
  lastActivityAt?: number,
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    name,
    participantNames: [],
    membership: "joined",
    isEncrypted: false,
    isMuted: false,
    lastActivityAt,
    unreadCount: 0,
    mentionCount: 0,
    hasDraft: false,
    hasFailedSend: false,
    ...overrides,
  };
}

function message(
  eventId: string,
  timestamp: number,
  overrides: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id: eventId,
    eventId,
    roomId: "!room:example.org",
    senderId: "@alice:example.org",
    senderName: "Alice",
    timestamp,
    kind: "text",
    body: "test body",
    deliveryState: "sent",
    isEdited: false,
    isHighlight: false,
    sendAttempt: 1,
    ...overrides,
  };
}

describe("server address normalization", () => {
  it("infers HTTPS and strips paths, queries, and fragments", () => {
    expect(normalizeServerUrl(" matrix.example.org/client?x=1#top ")).toEqual({
      ok: true,
      url: "https://matrix.example.org",
      strippedPath: true,
      inferredProtocol: true,
    });
  });

  it("allows HTTP only for loopback development servers", () => {
    expect(normalizeServerUrl("localhost:8008")).toMatchObject({
      ok: true,
      url: "http://localhost:8008",
    });
    expect(normalizeServerUrl("http://127.1.2.3:8008")).toMatchObject({
      ok: true,
    });
    expect(normalizeServerUrl("http://matrix.example.org")).toEqual({
      ok: false,
      code: "insecure-remote",
      message: "Use HTTPS unless the server is running on this device.",
    });
  });

  it("rejects credentials, unsafe schemes, and ambiguous backslashes", () => {
    expect(normalizeServerUrl("https://user:secret@example.org")).toMatchObject({
      ok: false,
      code: "credentials-not-allowed",
    });
    expect(normalizeServerUrl("ftp://example.org")).toMatchObject({
      ok: false,
      code: "unsupported-protocol",
    });
    expect(normalizeServerUrl("https:\\example.org")).toMatchObject({
      ok: false,
      code: "invalid",
    });
  });
});

describe("conversation ordering and local search", () => {
  const rooms = [
    conversation("!b", "Bravo", 50, { participantNames: ["Taylor"] }),
    conversation("!a", "Álpha", 100, { canonicalAlias: "#alpha:example.org" }),
    conversation("!c", "Charlie", 50),
  ];

  it("sorts by activity with deterministic ties without mutating input", () => {
    const sorted = sortConversations(rooms);
    expect(sorted.map(({ id }) => id)).toEqual(["!a", "!b", "!c"]);
    expect(rooms.map(({ id }) => id)).toEqual(["!b", "!a", "!c"]);
  });

  it("freezes known order while interaction is active", () => {
    const updated = [
      { ...rooms[0]!, lastActivityAt: 1_000 },
      rooms[1]!,
      rooms[2]!,
      conversation("!d", "Delta", 500),
    ];
    expect(
      mergeConversationList([rooms[1]!, rooms[2]!, rooms[0]!], updated, false).map(
        ({ id }) => id,
      ),
    ).toEqual(["!a", "!c", "!b", "!d"]);
  });

  it("merges a partial SDK cache without losing restored rooms or recency", () => {
    const restored = [
      conversation("!known", "Known room", 500, {
        participantNames: ["Alice", "Bob"],
        lastMessagePreview: "Restored latest message",
        hasFailedSend: true,
      }),
      conversation("!restored-only", "Restored only", 400),
    ];
    const cached = [
      conversation("!known", "Unnamed conversation", 100, {
        participantNames: [],
        lastMessagePreview: "Older SDK cache message",
      }),
      conversation("!sdk-only", "SDK only", 600),
    ];

    const merged = mergeConversationCacheSnapshot(restored, cached);

    expect(merged.map(({ id }) => id)).toEqual([
      "!known",
      "!restored-only",
      "!sdk-only",
    ]);
    expect(merged[0]).toMatchObject({
      name: "Known room",
      participantNames: ["Alice", "Bob"],
      lastActivityAt: 500,
      lastMessagePreview: "Restored latest message",
      hasFailedSend: true,
    });
  });

  it("accepts newer SDK cache activity while retaining optional restored metadata", () => {
    const merged = mergeConversationCacheSnapshot(
      [
        conversation("!room", "Project", 100, {
          canonicalAlias: "#project:example.org",
          avatarUrl: "https://example.org/avatar",
          lastMessagePreview: "Old message",
        }),
      ],
      [
        conversation("!room", "Project", 200, {
          lastMessagePreview: "New message",
        }),
      ],
    );

    expect(merged[0]).toMatchObject({
      canonicalAlias: "#project:example.org",
      avatarUrl: "https://example.org/avatar",
      lastActivityAt: 200,
      lastMessagePreview: "New message",
    });
  });

  it("drops a restored full roster when the SDK identifies a large room", () => {
    const restoredNames = Array.from(
      { length: 24 },
      (_, index) => `Member ${index + 1}`,
    );
    const merged = mergeConversationCacheSnapshot(
      [
        conversation("!room", "Large room", 100, {
          participantCount: 25,
          participantNames: restoredNames,
          membersComplete: true,
        }),
      ],
      [
        conversation("!room", "Large room", 100, {
          participantCount: 25,
          participantNames: [],
          membersComplete: false,
        }),
      ],
    );

    expect(merged[0]).toMatchObject({
      participantCount: 25,
      participantNames: [],
      membersComplete: false,
    });
  });

  it("retains known recency across a prepared partial timeline without retaining stale counters", () => {
    const merged = mergePreparedConversationSnapshot(
      [
        conversation("!room", "Project", 500, {
          lastMessagePreview: "Known latest",
          unreadCount: 9,
        }),
      ],
      [
        conversation("!room", "Project", undefined, {
          unreadCount: 0,
          mentionCount: 0,
        }),
      ],
    );

    expect(merged[0]).toMatchObject({
      lastActivityAt: 500,
      lastMessagePreview: "Known latest",
      unreadCount: 0,
      mentionCount: 0,
    });
  });

  it("does not pair a retained prepared timestamp with an older preview", () => {
    const merged = mergePreparedConversationSnapshot(
      [
        conversation("!room", "Project", 500, {
          lastMessagePreview: undefined,
        }),
      ],
      [
        conversation("!room", "Project", 100, {
          lastMessagePreview: "Older prepared message",
        }),
      ],
    );

    expect(merged[0]?.lastActivityAt).toBe(500);
    expect(merged[0]).not.toHaveProperty("lastMessagePreview");
  });

  it("filters accent-insensitively across aliases and participants", () => {
    expect(filterConversations(rooms, "alpha").map(({ id }) => id)).toEqual([
      "!a",
    ]);
    expect(filterConversations(rooms, "taylor").map(({ id }) => id)).toEqual([
      "!b",
    ]);
  });

  it("orders exact name matches ahead of alias and participant matches", () => {
    const results = searchConversations(
      [
        conversation("!participant", "Project", 300, {
          participantNames: ["Alpha"],
        }),
        conversation("!name", "Alpha", 100),
        conversation("!alias", "Elsewhere", 200, {
          canonicalAlias: "#alpha:example.org",
        }),
      ],
      "alpha",
    );
    expect(results.map(({ conversation: room }) => room.id)).toEqual([
      "!name",
      "!alias",
      "!participant",
    ]);
  });
});

describe("message integrity", () => {
  it("deduplicates server events and reconciles a local echo by transaction ID", () => {
    const optimistic = createOptimisticMessage({
      roomId: "!room:example.org",
      senderId: "@me:example.org",
      senderName: "Me",
      body: "hello",
      transactionId: "txn-1",
      timestamp: 10,
    });
    const server = message("$event", 11, {
      senderId: "@me:example.org",
      senderName: "Me",
      body: "hello",
      transactionId: "txn-1",
    });
    const reconciled = reconcileTimeline(
      [optimistic],
      [server, { ...server, body: "newest copy" }],
    );
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]).toMatchObject({
      id: "local:txn-1",
      eventId: "$event",
      transactionId: "txn-1",
      deliveryState: "sent",
      body: "newest copy",
    });
  });

  it("keeps retry idempotent and increments the visible attempt", () => {
    const optimistic = createOptimisticMessage({
      roomId: "!room:example.org",
      senderId: "@me:example.org",
      senderName: "Me",
      body: "hello",
      transactionId: "txn-1",
      timestamp: 10,
    });
    const retry = prepareMessageRetry(markMessageFailed(optimistic));
    expect(retry).toMatchObject({
      id: optimistic.id,
      transactionId: "txn-1",
      deliveryState: "sending",
      sendAttempt: 2,
    });
  });

  it("cannot retain stale content when a redaction replaces an event", () => {
    const reconciled = reconcileTimeline(
      [message("$redacted", 1, { formattedBody: "<b>private</b>" })],
      [message("$redacted", 1, { kind: "redacted", body: undefined })],
    );
    expect(reconciled[0]).toMatchObject({ kind: "redacted" });
    expect(reconciled[0]?.body).toBeUndefined();
    expect(reconciled[0]?.formattedBody).toBeUndefined();
  });
});

describe("unread state and receipts", () => {
  const timeline = [
    message("$1", 1),
    message("$2", 2, { senderId: "@me:example.org" }),
    message("$3", 3, { isHighlight: true }),
    message("$4", 4, { kind: "redacted", body: undefined }),
  ];

  it("uses server counts for an incomplete loaded range", () => {
    expect(
      calculateUnreadState({
        messages: timeline,
        currentUserId: "@me:example.org",
        serverUnreadCount: 8,
        serverMentionCount: 2,
        serverReceiptEventId: "$not-loaded",
      }),
    ).toMatchObject({
      unreadCount: 8,
      mentionCount: 2,
      source: "server",
    });
  });

  it("counts only readable messages from other people on a complete range", () => {
    expect(
      calculateUnreadState({
        messages: timeline,
        currentUserId: "@me:example.org",
        serverReceiptEventId: "$1",
        timelineCompleteSinceReceipt: true,
      }),
    ).toMatchObject({
      unreadCount: 1,
      mentionCount: 1,
      source: "loaded-timeline",
    });
  });

  it("selects a sufficiently visible latest event and never regresses", () => {
    const candidate = selectLatestReceiptCandidate({
      messages: timeline,
      visibility: [
        { eventId: "$1", visibleRatio: 1, visibleForMs: 500 },
        { eventId: "$3", visibleRatio: 0.8, visibleForMs: 500 },
        { eventId: "$4", visibleRatio: 1, visibleForMs: 500 },
      ],
    });
    expect(candidate).toBe("$3");
    expect(
      decideReadReceipt({
        messages: timeline,
        candidateEventId: "$1",
        lastReceiptEventId: "$3",
        isConversationActive: true,
        isDocumentVisible: true,
        isWindowFocused: true,
        now: 1_000,
      }),
    ).toEqual({ action: "ignore", reason: "would-regress" });
  });

  it("debounces a valid receipt without losing its target", () => {
    expect(
      decideReadReceipt({
        messages: timeline,
        candidateEventId: "$3",
        lastReceiptEventId: "$1",
        isConversationActive: true,
        isDocumentVisible: true,
        isWindowFocused: true,
        now: 1_500,
        lastSentAt: 1_000,
        debounceMs: 750,
      }),
    ).toEqual({ action: "defer", eventId: "$3", retryAt: 1_750 });
  });
});

describe("notification decisions", () => {
  const incoming = message("$notify", 1);

  it("suppresses own, muted, visible, and duplicate notifications", () => {
    const base = {
      message: incoming,
      currentUserId: "@me:example.org",
      permission: "granted" as const,
      isMuted: false,
      isConversationActive: false,
      isDocumentVisible: true,
      isWindowFocused: true,
      isNotifiable: true,
      alreadyNotified: new Set<string>(),
    };
    expect(decideNotification(base)).toMatchObject({ notify: true });
    expect(
      decideNotification({ ...base, message: { ...incoming, senderId: "@me:example.org" } }),
    ).toEqual({ notify: false, reason: "own-message" });
    expect(decideNotification({ ...base, isMuted: true })).toEqual({
      notify: false,
      reason: "muted-conversation",
    });
    expect(
      decideNotification({ ...base, isConversationActive: true }),
    ).toEqual({ notify: false, reason: "conversation-visible" });

    const ledger = new NotificationLedger(2);
    ledger.remember(incoming.roomId, incoming.eventId!);
    expect(decideNotification({ ...base, alreadyNotified: ledger.keys })).toEqual({
      notify: false,
      reason: "duplicate",
    });
  });

  it("bounds notification identities without retaining content", () => {
    const ledger = new NotificationLedger(2);
    ledger.remember("!room", "$1");
    ledger.remember("!room", "$2");
    ledger.remember("!room", "$3");
    expect(ledger.has("!room", "$1")).toBe(false);
    expect(ledger.keys.size).toBe(2);
  });
});

describe("timeline scroll decisions", () => {
  it("follows only an active reader already near latest", () => {
    expect(
      decideTimelineFollow({
        update: "append",
        appendedMessageCount: 1,
        isConversationActive: true,
        wasNearBottom: true,
      }),
    ).toBe("follow-latest");
    expect(
      decideTimelineFollow({
        update: "append",
        appendedMessageCount: 1,
        isConversationActive: true,
        wasNearBottom: false,
      }),
    ).toBe("preserve-and-show-jump");
  });

  it("compensates scroll height or a stable anchor when prepending", () => {
    expect(
      calculatePrependScrollTop({
        previousScrollTop: 300,
        previousScrollHeight: 1_000,
        nextScrollHeight: 1_600,
      }),
    ).toBe(900);
    expect(
      calculateAnchoredScrollTop({
        previousScrollTop: 300,
        previousAnchorTop: 200,
        nextAnchorTop: 780,
      }),
    ).toBe(880);
  });
});

describe("activity, shortcuts, and connection state", () => {
  it("deduplicates activity without inflating its count", () => {
    const duplicate: ActivityItem[] = [
      {
        id: "old",
        kind: "mention",
        roomId: "!room",
        eventId: "$event",
        timestamp: 1,
        title: "Mention",
        count: 1,
        isRead: false,
      },
      {
        id: "new",
        kind: "mention",
        roomId: "!room",
        eventId: "$event",
        timestamp: 2,
        title: "Updated mention",
        count: 1,
        isRead: true,
      },
    ];
    expect(deduplicateActivityItems(duplicate)).toEqual([
      expect.objectContaining({ id: "new", count: 1, isRead: true }),
    ]);
  });

  it("maps familiar shortcuts and protects IME composition", () => {
    expect(mapKeyboardShortcut({ key: "k", metaKey: true })).toEqual({
      intent: "focus-global-search",
      preventDefault: true,
    });
    expect(mapKeyboardShortcut({ key: ",", ctrlKey: true })).toEqual({
      intent: "open-settings",
      preventDefault: true,
    });
    expect(
      mapKeyboardShortcut({ key: "Enter", shiftKey: true }, "composer"),
    ).toEqual({ intent: "insert-newline", preventDefault: false });
    expect(
      mapKeyboardShortcut({ key: "Enter", isComposing: true }, "composer"),
    ).toBeUndefined();
  });

  it("never claims connected before ready sync and bounds reconnect delay", () => {
    const idle = initialConnectionState(0);
    expect(
      transitionConnectionState(idle, { type: "sync-ready", at: 1 }),
    ).toBe(idle);
    const connecting = transitionConnectionState(idle, {
      type: "connect-requested",
      at: 2,
    });
    expect(
      transitionConnectionState(connecting, { type: "sync-ready", at: 3 }),
    ).toMatchObject({ status: "connected", attempt: 0 });
    expect(
      calculateReconnectDelay(20, {
        baseDelayMs: 1_000,
        maximumDelayMs: 30_000,
      }),
    ).toBe(30_000);
  });
});
