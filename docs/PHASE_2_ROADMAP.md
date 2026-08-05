# Phase 2 roadmap

## How priorities are assigned

This roadmap records the Stage 2 baseline now present in the repository and orders the next work; it does not promise dates. “Implemented baseline” means the application has a wired user flow and controlled tests. It does **not** mean broad homeserver interoperability, independent security review, or enterprise production qualification is complete. Each initiative is assessed on five dimensions:

- **User value:** frequency and importance of the problem solved.
- **Reliability risk:** likelihood that deferring or implementing it poorly causes lost messages, inaccessible history, duplicate actions, notification distrust, or support burden.
- **Architecture risk:** how early interfaces/data models must be proven to avoid a rewrite.
- **Business value:** effect on workplace adoption, administration, identity, and deployment.
- **Effort:** relative end-to-end engineering, security, design, interoperability, test, and operations cost. `S`, `M`, `L`, and `XL` are comparative, not estimates.

User value is the first filter. Reliability and architectural risk can move foundational work earlier even when its immediate UI surface is small. Business value breaks close ties; lower effort favors a smaller dependable vertical slice, not a broad partial implementation.

Priority meanings:

- **P0 — trust and daily-use gaps:** complete before positioning Delima as a dependable general workplace client.
- **P1 — adoption and platform depth:** start architecture discovery early; ship after the P0 contracts are stable.
- **P2 — advanced collaboration:** valuable but large or less frequent than core messaging.
- **P3 — expression and automation:** useful after core communication is complete.

## Ranked initiatives and current status

| Rank | Status | Priority | Initiative and included requested features | User | Reliability risk | Architecture risk | Business | Effort | Why here |
| ---: | --- | :---: | --- | :---: | :---: | :---: | :---: | :---: | --- |
| 1 | Implemented baseline; qualification remains | P0 | **Encrypted account trust and retained history:** own-device SAS verification, guarded recovery setup, recovery-key/passphrase backup unlock, multi-year pagination, archived rooms | H | H | H | H | L | This closes the largest UI gap in encrypted-room support, while real-device/homeserver matrices and independent review remain release work. |
| 2 | Implemented baseline | P0 | **Core message relations:** replies, reactions, own-message editing, own-message redaction | H | H | H | H | L | One normalized relation model now handles canonical and optimistic identity. Threads, edit history, power-level moderation, and broader interoperability remain separate work. |
| 3 | Implemented baseline; qualification remains | P0 | **Secure media:** Matrix-hosted files and allowlisted image previews, including encrypted attachments | H | H | H | H | L | The client has authenticated upload/download, encryption, limits, progress/cancel, and object-URL cleanup; scanning, resume, and broad media-server qualification remain. |
| 4 | Implemented baseline; provider/server variance remains | P0 | **Workplace onboarding:** `.well-known` discovery, advertised Matrix SSO/CAS, user search, invitations, private room/direct-message creation | H | H | H | H | XL | The standards-oriented baseline is wired without provider-specific assumptions; registration, provider policy, full public-directory/alias workflows, and enterprise qualification remain. |
| 5 | Implemented browser baseline; deployment gate remains | P0 | **Notification trust:** All/Mentions/Off, quiet hours, per-room overrides, one-tab leadership, service-worker event deep links | H | H | M | H | M | Delima now explains and applies browser-local policy, avoids duplicate tab alerts, and is ready to receive web push. A deployed Matrix push gateway/credentials and a complete Matrix push-rule editor remain unresolved. |
| 6 | Planned | P1 | **Desktop foundation:** desktop packaging, native notifications, background synchronization, deep links, protocol-handler registration, automatic application updates | H | H | H | H | XL | These are one platform program, not independent checkboxes. A Tauri/Electron compatibility and security spike can begin now, but a distributable wrapper should follow proven credential, notification, and lifecycle contracts. |
| 7 | Implemented baseline; progressive qualification remains | P1 | **Unified search:** people, conversations, messages, files, encrypted history, and exact-event navigation | H | M | H | H | L | A session-scoped plaintext local index serves encrypted content without uploading decrypted text; Matrix directory/plaintext search supplements discovery. Large-account performance, storage limits, and real-server variance remain release work. |
| 8 | Partial details shell; content planned | P1 | **Conversation context:** participant details, shared-files view, pinned messages | M | M | M | H | M | The current details dialog hosts security, notifications, and invitations. Participant inventory, shared files, and pins can reuse the new onboarding/media/search primitives. |
| 9 | Planned | P1 | **Structured collaboration:** threads, Spaces | M | H | H | H | L | Both affect navigation, unread counts, receipts, notification routing, and URL/deep-link identity. Threads should build on the relation model; Spaces should preserve the simple flat default. |
| 10 | Planned | P1 | **Account/device protection:** multiple accounts, application lock | M | H | H | H | L | Storage is already account-scoped, but safe concurrent sessions, notification routing, crypto stores, logout cleanup, lock-key handling, and desktop credential storage require a full lifecycle design. |
| 11 | Planned | P2 | **Governance:** moderation tools, administrative policies | M | H | M | H | L | Important for organizational deployment, but scope ranges from room-level actions to managed-client policy. Build after identity, participant, and audit-safe action contracts exist. |
| 12 | Planned | P2 | **Synchronous communication:** voice calls, video calls, screen sharing | H | H | H | H | XL | High value, high failure/support cost. Requires Matrix call interoperability, TURN, permissions, device switching, ringing/background lifecycle, E2EE decisions, accessibility, CSP changes, and desktop behavior. |
| 13 | Planned | P3 | **Asynchronous convenience:** scheduled messages | M | H | M | M | M | Useful, but correct server/client authority, time zones, offline behavior, edits/cancellation, and encryption make a dependable scheduler larger than its UI suggests. |
| 14 | Planned | P3 | **Expression and rich capture:** custom emoji, stickers, voice messages | M | M | M | L | M | Adds polish after media, upload, encryption, cache, accessibility, and moderation primitives are stable. |

## Implemented Stage 2 slices and remaining gates

### 1. Encrypted trust vertical slice

Delima now has a guided plain-language flow covering live account posture, incoming/outgoing own-device SAS verification, non-destructive recovery setup, recovery-key/passphrase backup unlock, interruption, progress, recoverable failure, and explicit success. The client then decrypts needed historical sessions on demand while browsing instead of blocking on a full-account import. SDK crypto APIs remain behind a Delima service contract. Recovery inputs and generated/raw key bytes do not enter Zustand, URLs, diagnostics, local storage, or Delima's ordinary IndexedDB records.

Remaining release/qualification gate:

- Tested against existing verified/unverified devices, missing keys, wrong recovery input, interrupted sync, logout, storage denial, and session replacement.
- The UI distinguishes “keys still arriving,” “verification needed,” “recovery available,” and “history cannot be recovered” without claiming more certainty than the SDK provides.
- Independent security review covers secret lifetime, SDK storage, screenshots/clipboard/downloads, CSP, and future desktop IPC implications. Delima must not describe the dependency stack as independently audited until that work exists.
- A private real-Matrix matrix covers compatible/incompatible SDK methods, homeserver versions, cross-signing states, interactive-auth requirements, and backup variants.

### 2. Relation-aware message model

Normalized relation metadata and projection now sit beneath reply/reaction/edit/redaction controls. Reconciliation preserves event/transaction identity, applies only valid same-sender edits, removes redacted content, deduplicates reactions per sender/key, and rolls failed optimistic effects out of the visible projection. Read/unread and notification behavior remains separate from relation actions.

Delivered interaction order:

1. Replies with accessible quoted context and jump-to-parent.
2. Own-message editing with optimistic UI and an edited marker; edit-history presentation remains deferred.
3. Own-message deletion/redaction with irreversible-action confirmation; moderator power-level actions remain deferred.
4. Reactions with deduplicated sender aggregation and optimistic rollback.

### 3. Secure media pipeline

The host-neutral attachment path now covers authenticated Matrix upload/download, Matrix content URIs, encrypted-file metadata, normalized MIME/name input, a 50 MiB upload cap, a 100 MiB download cap, progress/cancel handling, local decryption, a narrow raster-image preview allowlist, and object-URL cleanup. It deliberately does not claim MIME-byte sniffing, malware scanning, resumable upload, durable file queuing, or a thumbnail service.

Remaining release gate: encrypted and unencrypted real-server round trips, cancellation/failure recovery, malicious/mislabeled inputs, oversized/chunked responses, expired media auth, cross-origin redirects, low-memory behavior, keyboard/screen-reader operation, user-authored image descriptions, and server-side retention/scanning policy documentation.

### 4. Identity and conversation onboarding

Server discovery, advertised authentication-method selection, and account session activation are now separate contracts. Browser Matrix SSO/CAS uses a per-attempt state and a single-use login token; user-directory search, private direct/group creation with optional initial encryption, invitations, and Activity accept/decline are wired through the gateway.

The baseline intentionally avoids provider-specific UI/domain assumptions. Global search can query a compatible public-room directory, but a dedicated directory browser and direct alias-join workflow remain absent. Other remaining work includes registration/password reset, broader delegated-auth/OIDC policy, interactive-auth variants, room administration, enterprise configuration, federation/privacy guidance, and a supported homeserver/provider matrix.

### 5. Notification rules, then desktop spike

Delima now persists and explains All/Mentions/Off, browser-local recurring quiet hours, and per-room overrides separately from unread/read state. A room Off override is also sent as a Matrix room mute when supported; other modes remain local policy. A Web-Locks leader holds sync/alert authority for a restored account, and the notification service worker carries a click to its exact event. A closed browser still needs a deployment-owned Matrix push gateway and VAPID/web-push credentials; the client deliberately does not pretend that a static site can supply them.

Next, qualify the leader/follower hand-off and deploy a real Matrix push gateway before adding native notifications. In parallel, use a throwaway desktop spike to compare Electron and Tauri for Matrix crypto/WASM, background sync, storage, notification activation, deep links, updates, memory, signing, and sandboxed IPC.

Do not choose the wrapper from bundle-size marketing alone. Choose it from a measured compatibility/security matrix, then discard spike shortcuts and implement a least-privilege host adapter.

### 6. Deep history and archived rooms

Delima paginates historical events in 100-event pages with room-scoped single-flight requests and bounded decryption concurrency. The timeline automatically loads near its top, can seek to a chosen date or one/three years/the beginning with progress and cancellation, preserves the reader's exact prepend anchor, and bounds ordinary rendering to 320 messages. Homeserver-retained left rooms appear in a separate Archived scope and are deliberately read-only. Remaining qualification includes very large-room performance, homeserver retention variance, gaps/limited visibility, membership edge cases, and real encrypted histories whose keys are partially missing.

### 7. Search and contextual navigation

Delima now presents one Teams-style search surface with **People**, **Conversations**, **Messages**, and **Files** scopes, type-ahead groups, sender/conversation/date/attachment filters, keyboard query qualifiers, ranked snippets, and exact-event navigation. Joined/archived metadata and known participants are searched locally, while compatible Matrix user and public-room directories extend discovery.

Message, file-metadata, and link content is projected into the session-scoped `delima-message-search` IndexedDB database after normalization/decryption. The searchable plaintext is also hydrated into an in-memory token/postings index, allowing type-ahead queries to inspect a bounded candidate set instead of rescanning storage. Live events update incrementally; edits replace the stable event document; redactions and removed rooms delete indexed records. Batched hydration yields to the UI, and per-room checkpoints allow recent-first history backfill to resume without holding entire timelines in application memory.

Encrypted search remains client-only: Delima does not submit decrypted encrypted-room text to Synapse. Homeserver event search is an optional supplement only for content that is already plaintext to that server. Coverage is therefore progressive and specific to one account session/browser profile/origin/device; retained history, room visibility, available encryption keys, IndexedDB quotas, and server rate limits bound completeness. File search covers names, captions/message text, MIME metadata, and links, not binary file contents.

Remaining release/qualification gate:

- Measure hydration, query latency, backfill rate, IndexedDB size/quota behavior, idle CPU, and memory on large/old accounts and constrained devices.
- Exercise unsupported/disabled/slow homeserver search and directory endpoints without delaying local results or surfacing false completeness.
- Verify recent-first checkpoints, cancellation, reload/resume, logout cleanup, storage denial/fallback, edits, redactions, removed rooms, key recovery, and permanently missing keys against real encrypted histories.
- Qualify event-context navigation across retention gaps, membership changes, encrypted events, and homeserver/SDK variants.
- Make the deliberate plaintext-at-rest search tradeoff prominent in release/privacy documentation and include it in application-security review.

Participant details, shared files, and pins should then reuse the search/media/index primitives inside the optional details pane. Threads follow the relation model; Spaces follow only after selected/unread/deep-link state can be nested without destabilizing the simple conversation list.

### 8. Administration and calls

Moderation should start with auditable room-level permissions and safe confirmation/recovery behavior. Administrative policies need a separate managed-deployment design: configuration authenticity, precedence, user visibility, retention, export, and privacy cannot be inferred from ordinary Matrix power levels.

Calls require a dedicated interoperability project. Begin with a capability spike and one-to-one voice; do not show call controls until incoming/outgoing/ringing/failure/device-permission flows all work. Add video and screen sharing only after background/native lifecycle, TURN diagnostics, accessibility, and security are proven.

## Cross-cutting acceptance criteria

Every roadmap feature must satisfy the Phase 1 quality bar before it is labeled available:

- Loading, success, failure, cancellation where relevant, and a recovery path.
- Online, reconnecting, offline, reload, logout, account switch, and browser-storage-failure behavior.
- Encrypted and unencrypted room behavior where the feature can contain message content.
- Stable event/transaction identity with no duplicate or disappearing UI.
- Correct unread, receipt, Activity, search-index, and notification consequences.
- Keyboard and screen-reader operation, visible focus, reduced motion, 200% zoom, and non-color status cues.
- Plain-language errors with no tokens, secrets, keys, or message bodies in diagnostics.
- Cache/storage schema migration and account-scoped cleanup.
- Unit/integration tests plus controlled end-to-end coverage; no dependency on a public Matrix server.
- Updated known limitations and third-party/license/security review.

## Recommended next development step

Build a **private deterministic Matrix interoperability harness** and harden the implemented Stage 2 slices before expanding breadth. Cover multiple homeserver/SDK versions, encrypted and unencrypted rooms, two-device SAS, recovery setup/restore variants, encrypted media transfer, SSO callbacks, directory/invite/creation permissions, local/server search and history-backfill behavior, push-rule/mute behavior, reload/logout/storage failure, and malicious media cases. Keep it off uncontrolled public accounts and publish the supported capability matrix.

In parallel, the best next user-facing program is **conversation context** (participants, shared files, and pins), reusing the new search/relation/media foundations. A measured desktop spike can proceed beside that work, but native packaging should not ship before credential storage, background lifecycle, notification activation, deep links, signing, updates, and least-privilege IPC are proven.
