# Delima UI integration contract

`DelimaApp` is a client-side view that receives normalized data. Import the component and its types from `src/ui` and pass one controlled `DelimaViewModel` plus a stable `DelimaActions` object.

## State ownership

- The application layer owns authentication, connection truth, room ordering, unread counts, notification decisions, persistence, and optimistic-event reconciliation.
- `conversations` must already be predictably ordered. The UI preserves that order while applying its local text filter.
- `messages` must be chronological and deduplicated, with stable event or transaction IDs. Raw Matrix events and raw HTML must never be passed to the UI.
- Relation projections (`reply`, `reactions`, edited/redacted state) must already be validated against canonical room/event/sender identity. Capability flags decide which reply/edit/delete/reaction controls exist; the UI does not infer Matrix power levels.
- Attachment descriptors may contain only normalized display metadata plus a Matrix content descriptor. Remote/authenticated bytes are loaded through `onLoadAttachment`; never pass access tokens or raw homeserver URLs into JSX. Object URLs created by the timeline are short-lived and revoked.
- Composer text is controlled through `activeConversation.draft` and `onDraftChange`. Start a draft write for that conversation on each change.
- `onLoadMentionCandidates` expands the local suggestions when the user types `@`. Exclude the current account and blocked accounts. The composer inserts a Matrix ID and the adapter builds `m.mentions`.
- `onSendMessage` may resolve after a message is safely accepted into the optimistic queue. Rejecting keeps the draft visible and presents a recovery message. The service remains responsible for transaction IDs and duplicate-send prevention.
- `firstUnreadMessageId` places the new-message divider. `onMessagesVisible` reports content that actually crossed the timeline visibility threshold; only the centralized read-state service should decide whether to send a receipt.
- Use the exact connection state. Cached content remains available for every non-connected state, and the UI never relabels an offline session as connected.

## Content and security

- Plain text belongs in `MessageViewModel.body`. Basic formatting uses `segments`; links are rendered only for `http:` and `https:` URLs with a new browsing context protected by `noopener noreferrer`.
- Convert authenticated Matrix media to trusted browser-safe URLs before passing `avatarUrl`. Avatar requests use `no-referrer` and reserve fixed dimensions to avoid timeline movement.
- `onSendAttachment` owns validation, optional encryption, upload cancellation/progress, and the canonical Matrix event. The UI-selected `File` and preview URL are temporary and must not be treated as a durable outbox.
- Encryption trust view models contain public posture/progress only. SAS values and recovery credentials/keys flow through one-operation callbacks; they must not be copied into Zustand, persistence, URLs, diagnostics, or user-facing error details.
- Error strings must be plain language and must not contain access tokens, credentials, keys, or private message content. `errorDetails` is rendered as text, never HTML.
- Omit optional callbacks for unsupported controls. The UI then omits the control instead of presenting fake or disabled functionality.

## UI-owned behavior

- Pass a stable conversation ID and increment `conversationOpenCount` on each explicit open. This lets a dismissed recovery dialog reappear when a locked chat is selected again. The SDK’s supported methods determine whether the dialog can offer a decryption password, recovery key, or both.
- Keep message IDs stable through edits and decryption. The timeline uses them to preserve the reader’s position across layout changes.
- Set `view.theme` to `light`, `dark`, `paper`, `ocean`, `teams`, or `system`. The profile menu and Settings share the same options and change handler.

See [navigation and shortcuts](../../docs/DESIGN_SYSTEM.md).
