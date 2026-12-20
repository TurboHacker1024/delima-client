import type {
  ActivityItemViewModel,
  ConversationListItemViewModel,
  ConversationViewModel,
  ProfileViewModel,
  DelimaSettingsViewModel,
} from "@/src/ui/types";

export interface DemoWorkspace {
  profile: ProfileViewModel;
  conversations: ConversationListItemViewModel[];
  conversationDetails: Record<string, ConversationViewModel>;
  activity: ActivityItemViewModel[];
  settings: DelimaSettingsViewModel;
}

export function createDemoWorkspace(now = Date.now()): DemoWorkspace {
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  const conversations: ConversationListItemViewModel[] = [
    {
      id: "!design:delima.local",
      name: "Product design",
      kind: "group",
      participantNames: ["Maya Chen", "Theo Brooks", "Jordan Lee"],
      preview: "I added the final keyboard notes.",
      updatedAt: now - 9 * minute,
      unreadCount: 2,
      mentionCount: 1,
      isEncrypted: true,
    },
    {
      id: "!operations:delima.local",
      name: "Operations",
      kind: "group",
      participantNames: ["Priya Shah", "Marcus Webb"],
      preview: "The incident review starts at 2:30.",
      updatedAt: now - 46 * minute,
      unreadCount: 4,
    },
    {
      id: "!jordan:delima.local",
      name: "Jordan Lee",
      kind: "direct",
      participantNames: ["Jordan Lee"],
      preview: "That works for me — thank you.",
      updatedAt: now - 3 * hour,
      isEncrypted: true,
      presence: "available",
    },
    {
      id: "!launch:delima.local",
      name: "Launch readiness",
      kind: "group",
      participantNames: ["Maya Chen", "Priya Shah", "Theo Brooks"],
      preview: "Draft saved",
      updatedAt: now - day,
      hasDraft: true,
    },
    {
      id: "!retrospective:delima.local",
      name: "Release retrospective",
      kind: "group",
      participantNames: ["Maya Chen", "Priya Shah", "Theo Brooks"],
      preview: "Thanks, everyone — the follow-ups are documented.",
      updatedAt: now - 640 * day,
      isEncrypted: true,
      isArchived: true,
    },
  ];

  const conversationDetails: Record<string, ConversationViewModel> = {
    "!design:delima.local": {
      id: "!design:delima.local",
      name: "Product design",
      participantCount: 4,
      participantNames: ["Maya Chen", "Theo Brooks", "Jordan Lee"],
      membersComplete: true,
      participantSummary: "4 participants",
      statusText: "Maya, Theo, Jordan, and you",
      isEncrypted: true,
      firstUnreadMessageId: "$design-4",
      historyState: "idle",
      timelineState: "ready",
      messages: [
        {
          id: "$design-1",
          senderId: "@maya:delima.local",
          senderName: "Maya Chen",
          body: "Morning — the composer review is ready when you are.",
          timestamp: now - 72 * minute,
          canReply: true,
          canReact: true,
        },
        {
          id: "$design-2",
          senderId: "@maya:delima.local",
          senderName: "Maya Chen",
          body: "I kept the controls quiet and made the send state more explicit.",
          timestamp: now - 70 * minute,
          canReply: true,
          canReact: true,
        },
        {
          id: "$design-3",
          senderId: "@alex:delima.local",
          senderName: "Alex Morgan",
          body: "Nice. The restrained hierarchy reads much better now.",
          timestamp: now - 64 * minute,
          isOwn: true,
          canReply: true,
          canEdit: true,
          canDelete: true,
          canReact: true,
        },
        {
          id: "$design-4",
          senderId: "@theo:delima.local",
          senderName: "Theo Brooks",
          body: "Alex, could you check the keyboard path before handoff?",
          timestamp: now - 12 * minute,
          reply: {
            targetEventId: "$design-3",
            state: "available",
            senderName: "Alex Morgan",
            preview: "Nice. The restrained hierarchy reads much better now.",
            canJumpToEvent: true,
          },
          canReply: true,
          canReact: true,
        },
        {
          id: "$design-5",
          senderId: "@theo:delima.local",
          senderName: "Theo Brooks",
          body: "I added the final keyboard notes.",
          segments: [
            { type: "text", text: "I added the " },
            { type: "strong", text: "final keyboard notes" },
            { type: "text", text: "." },
          ],
          timestamp: now - 9 * minute,
          isEdited: true,
          reactions: [
            {
              key: "👍",
              count: 2,
              senderIds: ["@maya:delima.local", "@alex:delima.local"],
              hasCurrentUser: true,
              isPending: false,
            },
            {
              key: "🎉",
              count: 1,
              senderIds: ["@jordan:delima.local"],
              hasCurrentUser: false,
              isPending: false,
            },
          ],
          canReply: true,
          canReact: true,
        },
      ],
    },
    "!operations:delima.local": {
      id: "!operations:delima.local",
      name: "Operations",
      participantCount: 8,
      participantNames: [
        "Priya Shah",
        "Marcus Webb",
        "Maya Chen",
        "Theo Brooks",
        "Jordan Lee",
        "Nina Patel",
        "Sam Rivera",
      ],
      membersComplete: true,
      participantSummary: "8 participants",
      statusText: "Incident coordination and weekly planning",
      historyState: "idle",
      timelineState: "ready",
      messages: [
        {
          id: "$ops-1",
          senderId: "@priya:delima.local",
          senderName: "Priya Shah",
          body: "The incident review starts at 2:30. I’ve added the updated checklist.",
          timestamp: now - 46 * minute,
          canReply: true,
          canReact: true,
        },
        {
          id: "$ops-2",
          senderId: "@priya:delima.local",
          senderName: "Priya Shah",
          body: "Updated incident checklist",
          timestamp: now - 44 * minute,
          attachment: {
            kind: "file",
            name: "incident-review-checklist.pdf",
            mimeType: "application/pdf",
            size: 184_320,
          },
          canReply: true,
          canReact: true,
        },
      ],
      firstUnreadMessageId: "$ops-1",
    },
    "!jordan:delima.local": {
      id: "!jordan:delima.local",
      name: "Jordan Lee",
      participantCount: 2,
      participantNames: ["Jordan Lee"],
      membersComplete: true,
      participantSummary: "Direct conversation",
      statusText: "Available",
      presence: "available",
      participantPresence: [{
        userId: "@jordan:delima.local",
        name: "Jordan Lee",
        state: "available",
        statusMessage: "Available",
      }],
      isEncrypted: true,
      historyState: "complete",
      timelineState: "ready",
      messages: [
        {
          id: "$jordan-1",
          senderId: "@alex:delima.local",
          senderName: "Alex Morgan",
          body: "Can we move our check-in to tomorrow morning?",
          timestamp: now - 4 * hour,
          isOwn: true,
          readBy: [{
            userId: "@jordan:delima.local",
            name: "Jordan Lee",
          }],
          canReply: true,
          canEdit: true,
          canDelete: true,
          canReact: true,
        },
        {
          id: "$jordan-2",
          senderId: "@jordan:delima.local",
          senderName: "Jordan Lee",
          body: "That works for me — thank you.",
          timestamp: now - 3 * hour,
          canReply: true,
          canReact: true,
        },
      ],
    },
    "!launch:delima.local": {
      id: "!launch:delima.local",
      name: "Launch readiness",
      participantCount: 11,
      participantNames: ["Maya Chen", "Priya Shah", "Theo Brooks"],
      membersComplete: false,
      participantSummary: "11 participants",
      statusText: "Planning and release coordination",
      draft: "I’ve reviewed the launch notes and",
      historyState: "complete",
      timelineState: "ready",
      messages: [
        {
          id: "$launch-1",
          senderId: "@priya:delima.local",
          senderName: "Priya Shah",
          body: "Please add any final launch risks before tomorrow’s review.",
          timestamp: now - day,
          canReply: true,
          canReact: true,
        },
      ],
    },
    "!retrospective:delima.local": {
      id: "!retrospective:delima.local",
      name: "Release retrospective",
      participantCount: 3,
      participantNames: ["Maya Chen", "Priya Shah", "Theo Brooks"],
      membersComplete: true,
      participantSummary: "3 current participants",
      statusText: "Archived encrypted chat",
      isEncrypted: true,
      isReadOnly: true,
      historyState: "idle",
      timelineState: "ready",
      messages: [
        {
          id: "$retrospective-1",
          senderId: "@maya:delima.local",
          senderName: "Maya Chen",
          body: "The release went smoothly. I captured the decisions and owners for the next cycle.",
          timestamp: now - 641 * day,
        },
        {
          id: "$retrospective-2",
          senderId: "@alex:delima.local",
          senderName: "Alex Morgan",
          body: "Thanks, everyone — the follow-ups are documented.",
          timestamp: now - 640 * day,
          isOwn: true,
        },
      ],
    },
    "!research:delima.local": {
      id: "!research:delima.local",
      name: "Customer research",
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
      statusText: "Maya invited you",
      isEncrypted: true,
      historyState: "complete",
      timelineState: "ready",
      messages: [],
    },
  };

  for (const detail of Object.values(conversationDetails)) {
    if (detail.participantPresence) continue;
    detail.participantPresence = detail.participantNames?.map((name) => ({
      userId: `@${name.split(" ")[0].toLowerCase()}:delima.local`,
      name,
      state: "unknown",
    }));
  }

  return {
    profile: {
      displayName: "Alex Morgan",
      accountAddress: "@alex:delima.local",
      presenceLabel: "Available",
    },
    conversations,
    conversationDetails,
    activity: [
      {
        id: "activity-design-mention",
        kind: "mention",
        title: "Theo mentioned you",
        description: "Product design · Keyboard review",
        timestamp: now - 12 * minute,
        conversationId: "!design:delima.local",
        messageId: "$design-4",
        isUnread: true,
      },
      {
        id: "activity-operations-unread",
        kind: "unread",
        title: "4 unread messages",
        description: "Operations",
        timestamp: now - 46 * minute,
        conversationId: "!operations:delima.local",
        messageId: "$ops-1",
        isUnread: true,
      },
      {
        id: "activity-research-invitation",
        kind: "invitation",
        title: "Conversation invitation",
        description: "Customer research · Invited by Maya Chen",
        timestamp: now - 2 * hour,
        conversationId: "!research:delima.local",
        isUnread: true,
      },
    ],
    settings: {
      notifications: {
        supported: typeof Notification !== "undefined",
        permission:
          typeof Notification === "undefined" ? "denied" : Notification.permission,
        enabled:
          typeof Notification !== "undefined" && Notification.permission === "granted",
        description:
          "Delima can alert you while this browser is open. Browser notifications cannot be guaranteed after it closes.",
        mode: "all",
        quietHours: {
          enabled: false,
          startMinutes: 22 * 60,
          endMinutes: 8 * 60,
        },
        roomModes: {},
      },
      security: {
        encryptedMessagingAvailable: true,
        deviceVerificationAvailable: false,
        secureHistoryRecoveryAvailable: false,
        browserStorageNotice:
          "This web version stores the session on this browser. A future desktop version will use operating-system credential storage.",
      },
    },
  };
}
