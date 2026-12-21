import { create } from "zustand";
import type {
  ActivityItemViewModel,
  AuthenticationViewModel,
  ConnectionViewModel,
  ConversationListItemViewModel,
  ConversationViewModel,
  MessageViewModel,
  ProfileViewModel,
  DelimaSettingsViewModel,
  DelimaSignedInViewModel,
  DelimaViewModel,
  ThemePreference,
} from "@/src/ui/types";

export interface WorkspacePayload {
  profile: ProfileViewModel;
  conversations: readonly ConversationListItemViewModel[];
  conversationDetails: Record<string, ConversationViewModel>;
  activeConversationId?: string;
  activity?: readonly ActivityItemViewModel[];
  connection?: ConnectionViewModel;
  settings: DelimaSettingsViewModel;
  preferredConversationPaneWidth?: number;
}

interface DelimaStore {
  view: DelimaViewModel;
  conversationDetails: Record<string, ConversationViewModel>;
  setAuthentication(authentication: AuthenticationViewModel): void;
  startWorkspace(payload: WorkspacePayload): void;
  setConnection(connection: ConnectionViewModel): void;
  updateProfile(updates: Partial<ProfileViewModel>): void;
  setCall(call: DelimaSignedInViewModel["call"]): void;
  setConversations(conversations: readonly ConversationListItemViewModel[]): void;
  replaceWorkspaceData(
    conversations: readonly ConversationListItemViewModel[],
    conversationDetails: Record<string, ConversationViewModel>,
    activity: readonly ActivityItemViewModel[],
  ): void;
  upsertConversationData(
    summary: ConversationListItemViewModel | undefined,
    detail: ConversationViewModel,
    activity: readonly ActivityItemViewModel[],
  ): void;
  removeConversationData(
    conversationId: string,
    activity: readonly ActivityItemViewModel[],
  ): void;
  setConversationListStatus(loading: boolean, error?: string): void;
  setConversation(conversation: ConversationViewModel): void;
  openConversation(conversationId: string): void;
  setSection(section: DelimaSignedInViewModel["section"]): void;
  setDraft(conversationId: string, draft: string): void;
  appendMessage(conversationId: string, message: MessageViewModel): void;
  updateMessage(
    conversationId: string,
    messageId: string,
    update: Partial<MessageViewModel>,
  ): void;
  setTheme(theme: ThemePreference): void;
  setSettings(settings: DelimaSettingsViewModel): void;
  setActivity(activity: readonly ActivityItemViewModel[]): void;
  setPaneWidth(width: number): void;
  signOut(theme?: ThemePreference): void;
}

const initialView: DelimaViewModel = {
  mode: "auth",
  authentication: { state: "restoring" },
  theme: "system",
};

function updateConversationDetail(
  state: DelimaStore,
  conversationId: string,
  updater: (conversation: ConversationViewModel) => ConversationViewModel,
): Partial<DelimaStore> {
  const current = state.conversationDetails[conversationId];
  if (!current) return {};
  const conversation = updater(current);
  const conversationDetails = {
    ...state.conversationDetails,
    [conversationId]: conversation,
  };
  if (state.view.mode !== "app" || state.view.activeConversationId !== conversationId) {
    return { conversationDetails };
  }
  return {
    conversationDetails,
    view: { ...state.view, activeConversation: conversation },
  };
}

export const useDelimaStore = create<DelimaStore>((set) => ({
  view: initialView,
  conversationDetails: {},

  setAuthentication: (authentication) =>
    set((state) => ({
      view: {
        mode: "auth",
        authentication,
        theme: state.view.theme,
      },
      conversationDetails: {},
    })),

  startWorkspace: (payload) =>
    set((state) => {
      const activeConversationId =
        payload.activeConversationId ?? payload.conversations[0]?.id;
      return {
        conversationDetails: payload.conversationDetails,
        view: {
          mode: "app",
          section: "chat",
          theme: state.view.theme,
          connection: payload.connection ?? {
            state: "connecting",
            message: "Connecting to your server…",
          },
          profile: payload.profile,
          conversations: payload.conversations,
          activeConversationId,
          activeConversation: activeConversationId
            ? payload.conversationDetails[activeConversationId]
            : undefined,
          activity: payload.activity ?? [],
          settings: payload.settings,
          preferredConversationPaneWidth: payload.preferredConversationPaneWidth,
        },
      };
    }),

  setConnection: (connection) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, connection } }
        : {},
    ),

  updateProfile: (updates) =>
    set((state) => state.view.mode === "app"
      ? { view: { ...state.view, profile: { ...state.view.profile, ...updates } } }
      : {}),

  setCall: (call) => set((state) =>
    state.view.mode === "app" ? { view: { ...state.view, call } } : {},
  ),

  setConversations: (conversations) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, conversations } }
        : {},
    ),

  replaceWorkspaceData: (conversations, conversationDetails, activity) =>
    set((state) => {
      if (state.view.mode !== "app") return {};
      const activeConversationId =
        state.view.activeConversationId &&
        conversationDetails[state.view.activeConversationId]
          ? state.view.activeConversationId
          : conversations[0]?.id;
      return {
        conversationDetails,
        view: {
          ...state.view,
          conversations,
          activity,
          activeConversationId,
          activeConversation: activeConversationId
            ? conversationDetails[activeConversationId]
            : undefined,
        },
      };
    }),

  upsertConversationData: (summary, detail, activity) =>
    set((state) => {
      if (state.view.mode !== "app") return {};
      const existing = state.view.conversations.findIndex(
        (conversation) => conversation.id === detail.id,
      );
      const conversations = summary
        ? existing >= 0
          ? state.view.conversations.map((conversation, index) =>
              index === existing ? summary : conversation,
            )
          : [...state.view.conversations, summary]
        : state.view.conversations.filter(
            (conversation) => conversation.id !== detail.id,
          );
      const conversationDetails = {
        ...state.conversationDetails,
        [detail.id]: detail,
      };
      return {
        conversationDetails,
        view: {
          ...state.view,
          conversations,
          activity,
          activeConversation:
            state.view.activeConversationId === detail.id
              ? detail
              : state.view.activeConversation,
        },
      };
    }),

  removeConversationData: (conversationId, activity) =>
    set((state) => {
      if (state.view.mode !== "app") return {};
      const conversations = state.view.conversations.filter(
        (conversation) => conversation.id !== conversationId,
      );
      const conversationDetails = { ...state.conversationDetails };
      delete conversationDetails[conversationId];
      const activeConversationId =
        state.view.activeConversationId === conversationId
          ? conversations[0]?.id
          : state.view.activeConversationId;
      return {
        conversationDetails,
        view: {
          ...state.view,
          conversations,
          activity,
          activeConversationId,
          activeConversation: activeConversationId
            ? conversationDetails[activeConversationId]
            : undefined,
        },
      };
    }),

  setConversationListStatus: (isConversationListLoading, conversationListError) =>
    set((state) =>
      state.view.mode === "app"
        ? {
            view: {
              ...state.view,
              isConversationListLoading,
              conversationListError,
            },
          }
        : {},
    ),

  setConversation: (conversation) =>
    set((state) =>
      updateConversationDetail(state, conversation.id, () => conversation),
    ),

  openConversation: (conversationId) =>
    set((state) =>
      state.view.mode === "app" && state.conversationDetails[conversationId]
        ? {
            view: {
              ...state.view,
              section: "chat",
              activeConversationId: conversationId,
              conversationOpenCount: (state.view.conversationOpenCount ?? 0) + 1,
              activeConversation: state.conversationDetails[conversationId],
            },
          }
        : {},
    ),

  setSection: (section) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, section } }
        : {},
    ),

  setDraft: (conversationId, draft) =>
    set((state) => {
      const detailUpdate = updateConversationDetail(
        state,
        conversationId,
        (conversation) => ({ ...conversation, draft }),
      );
      if (state.view.mode !== "app") return detailUpdate;
      const conversations = state.view.conversations.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              hasDraft: draft.trim().length > 0,
            }
          : conversation,
      );
      const view = (detailUpdate.view ?? state.view) as DelimaSignedInViewModel;
      return { ...detailUpdate, view: { ...view, conversations } };
    }),

  appendMessage: (conversationId, message) =>
    set((state) =>
      updateConversationDetail(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.some((item) => item.id === message.id)
          ? conversation.messages
          : [...conversation.messages, message],
      })),
    ),

  updateMessage: (conversationId, messageId, update) =>
    set((state) =>
      updateConversationDetail(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId ? { ...message, ...update } : message,
        ),
      })),
    ),

  setTheme: (theme) =>
    set((state) => ({ view: { ...state.view, theme } } as Pick<DelimaStore, "view">)),

  setSettings: (settings) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, settings } }
        : {},
    ),

  setActivity: (activity) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, activity } }
        : {},
    ),

  setPaneWidth: (preferredConversationPaneWidth) =>
    set((state) =>
      state.view.mode === "app"
        ? { view: { ...state.view, preferredConversationPaneWidth } }
        : {},
    ),

  signOut: (theme) =>
    set((state) => ({
      conversationDetails: {},
      view: {
        mode: "auth",
        authentication: { state: "signed-out" },
        theme: theme ?? state.view.theme,
      },
    })),
}));
