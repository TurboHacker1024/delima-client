# Delima architecture

## Goals and constraints

Delima is a browser-first Matrix client whose Phase 1 architecture and Stage 2 feature slice optimize for messaging correctness, account trust, a fast cached shell, and a replaceable future desktop host. The central rule is that Matrix protocol/SDK objects stop at the adapter boundary: domain policy, application state, persistence, and React work with small Delima-owned types.

The browser connects directly to the Matrix server selected at sign-in. Delima does not proxy account credentials, messages, or encryption keys through an application backend.

```mermaid
flowchart LR
  User["User"] --> UI["React UI\nplain view models"]
  UI --> App["Application coordinator\nand Zustand snapshot"]
  App --> Domain["Pure domain policy"]
  App --> Gateway["Matrix gateway"]
  App <--> Search["Local search engine\nin-memory token postings"]
  Gateway --> SDK["Official matrix-js-sdk"]
  SDK <--> Server["Matrix server"]
  App <--> DelimaDB["Delima IndexedDB\nsession, drafts, cache"]
  Search <--> SearchDB["Search IndexedDB\nplaintext documents, checkpoints"]
  SDK <--> SDKDB["SDK IndexedDB\nsync and crypto"]
  App --> Notify["Browser notification adapter"]
  Worker["Vinext/Cloudflare host"] --> UI
```

## Layers and dependency direction

| Layer | Main locations | Responsibility | Must not own |
| --- | --- | --- | --- |
| Host | `app/`, `worker/`, `vite.config.ts` | Next App Router entry, Vinext/Vite build, Cloudflare Worker entry, deployment headers | Matrix session or conversation policy |
| UI | `src/ui/` | Semantic presentation, transient menus/search/filter state, responsive panes, focus and scroll mechanics | Raw SDK objects, token storage, unread calculations, notification eligibility |
| Application | `src/application/` | `DelimaController` lifecycle/orchestration, view-model mapping, current workspace snapshot, preferences, error boundary | Low-level Matrix event parsing |
| Domain | `src/domain/` | Delima models and pure policy for rooms, search, timelines, messages, blocking/privacy filtering, unread/read decisions, notifications, activity, connection state, and shortcuts | Browser APIs, React, IndexedDB, Matrix SDK imports |
| Search index | `src/search/` | Session-scoped plaintext search documents, batched persistence/hydration, in-memory token postings/ranking/snippets, room backfill checkpoints | Matrix SDK objects, UI state, encryption keys, network history traversal |
| Services | `src/services/` | Stable service import surface, trust-operation coordination, attachment cryptography boundary, browser notifications, safe development diagnostics | UI markup or duplicated persistent state |
| Matrix adapter | `src/matrix/` | Authentication, SDK construction, sync lifecycle, operations, listener ownership, error mapping, normalization, deduplication | React state and browser UI decisions |
| Persistence | `src/storage/` | Delima IndexedDB schema/versioning, account scoping, migrations, cache limits, cleanup | Network or UI behavior |

Dependencies point inward toward Delima-owned types. `src/ui` receives `DelimaViewModel` and `DelimaActions`; `src/application/mappers.ts` translates normalized domain models into those view models. `src/services/matrix-service.ts` is the stable application-facing export path for the gateway.

`DelimaRoot` creates one `DelimaController` for the mounted application, calls `boot`, and calls `dispose` on unmount. The controller owns the live gateway subscription, session identity, normalized conversations/timelines, search provider orchestration/history-backfill lifetime, draft/receipt timers, notification adapter, persistence calls, and action callbacks. The Zustand store is a presentation snapshot consumed by React; it does not initiate network or storage operations.

## State ownership boundaries

Delima deliberately distinguishes four kinds of state. A value should not be copied into another category without a clear reconciliation rule.

| Category | Examples | Owner/source of truth | Reconciliation rule |
| --- | --- | --- | --- |
| Server-authoritative | Valid session identity, global `m.ignored_user_list`, room membership, canonical events/relations, event IDs, server receipts, push-rule unread/highlight counts, room mute rules, encrypted attachment descriptors, device/cross-signing/secret-storage/key-backup posture | Matrix server, observed through `matrix-js-sdk` | Normalize into Delima models; replace or upsert when sync provides newer data. Partial local timelines do not overrule server counters, block state, or crypto posture. |
| Cached | Saved session, account-scoped blocked-user startup snapshot, ordered conversation snapshot with secure previews removed, recent unencrypted timelines and attachment descriptors, drafts, session-scoped plaintext search projections/checkpoints, SDK sync store, SDK crypto store | Delima IndexedDB, search IndexedDB, and SDK IndexedDB stores | Render as a working snapshot, label connection/search coverage separately, then refresh from sync. The blocked-user snapshot is a fail-closed barrier until account data is ready. Encrypted timelines are not duplicated into the ordinary timeline cache, but searchable fields from successfully decrypted events are deliberately persisted in the separate local index. Missing cache/index is not a server deletion. No recovery secret or encryption key is added to these records. |
| Optimistic/local durable | Outgoing local echo, transaction ID, sending/failed status, relation projection, per-conversation draft, notification preferences | Domain/application layer; drafts persist through `DelimaStorage`, notification rules through validated local preferences | Match sends/relations by event ID or transaction ID; roll failed relation effects back. The composer draft clears when the optimistic send is created; a failed ordinary message remains the retry surface. |
| Temporary UI | Open menu/dialog, user-directory query, selected local file/object URL, upload progress, SSO return state, SAS comparison, generated recovery key/recovery credential, in-memory timeline scroll snapshot | React/application operation state or session storage where explicitly described | Discard on completion, cancellation, navigation, or reload. Secret-bearing trust values never enter Zustand, Delima IndexedDB, local storage, URLs, diagnostics, or React error details. |

The selected section/conversation and current normalized workspace live in application state because they coordinate multiple UI regions. The last active conversation is persisted as metadata; a Delima timeline cache is hydrated or written only when Matrix room state and the crypto store have both affirmatively classified the room as unencrypted. Unknown and encrypted rooms fail closed for that ordinary cache: previews are scrubbed, timeline rows are purged, and secure timelines are rebuilt from the SDK path. Search is an explicit exception with its own plaintext projection and disclosure. Raw `MatrixRoom`, `MatrixEvent`, and client objects do not enter Zustand or the search index.

## Matrix SDK isolation

`src/matrix/factory.ts` is the only production module that dynamically imports and constructs `matrix-js-sdk`. The dynamic import keeps the SDK and crypto runtime out of server rendering and off the unauthenticated shell's critical path.

The boundary has four parts:

1. `sdk-types.ts` defines the small structural surface the adapter needs. Tests can provide controlled fake clients without importing or booting the full SDK.
2. `gateway.ts` exposes discovery and session management, sync, ignored-user account data, conversation membership and moderation, timeline history, search, message and media operations, account presence, direct calls, notifications, encryption-trust operations, and cleanup.
3. `event-bridge.ts` owns one fixed set of SDK listener bindings for the active client. `attach` first detaches any previous client; `stop`, logout, account replacement, session expiry, and cleanup detach them.
4. `normalize.ts` and `operations.ts` translate rooms/events/errors into Delima domain models and plain error shapes. The UI never calls SDK methods.

The factory namespaces SDK stores with a non-secret hash of server, user, and device identifiers. With a session, it starts the SDK IndexedDB sync store and initializes official Rust crypto when supported. Crypto success is reported separately from connection success.

### Authentication and session lifecycle

- Server input is normalized to an origin. Remote HTTP and embedded URL credentials are rejected; loopback HTTP is permitted for development.
- Login discovery accepts either an explicit safe server origin or a full Matrix account address. Account-address discovery fetches `/.well-known/matrix/client` with a bounded response and timeout, validates discovered URLs, then queries the homeserver's advertised login flows.
- Matrix OAuth uses discovery, dynamic client registration, and an authorization-code flow with PKCE. OAuth session data supports access-token refresh, refresh-token rotation, and revocation at sign-out.
- Password authentication uses an anonymous SDK client and keeps the password in memory for the request. Expired legacy password or SSO sessions require fresh sign-in.
- Browser SSO uses the SDK-generated homeserver SSO/CAS URL, a per-attempt random state stored in session storage, and a single-use Matrix login token. Callback state is verified before exchange, and the login token/state parameters are removed from the URL and storage whether the exchange succeeds or fails.
- A restored session is normalized and checked for local expiry, then validated with `whoami` before it becomes active.
- Activating another session releases the prior client and listeners before installing the new one.
- Logout detaches listeners, asks the server to invalidate the session, stops the client, attempts to clear SDK stores, then removes the account-scoped Delima records. Server/SDK cleanup failure does not prevent local application sign-out; failure to clear Delima's own account records is surfaced with an instruction to clear site data on a shared device.

Registration/password reset, provider-specific delegated-auth policy, and multiple active accounts remain outside the current lifecycle. Homeserver discovery and advertised Matrix SSO are capability-dependent and do not bypass CORS.

### Synchronization and connection truth

The gateway attaches listeners before starting the client, uses a small initial timeline, lazy member loading, and chronological pending events. It emits cached SDK-backed rooms before a prepared sync where possible. Presence sync remains enabled for an empty block list; when any account is blocked, Delima disables presence at startup and publishes offline because Matrix has no per-recipient presence privacy control.

Only SDK `PREPARED`/`SYNCING` states produce Delima's `connected` state. Catch-up/reconnecting and browser network state map to reconnecting/offline; sync errors and expired sessions remain distinct. The current SDK owns network retry scheduling. Delima contains a pure bounded exponential-backoff policy for controlled orchestration/tests, while the gateway bounds the attempt value it exposes; that should not be mistaken for an independent Phase 1 background sync engine.

The event bridge handles room metadata, unread changes, timeline append/prepend/reset, redaction, local-echo updates, and decryption updates. Event IDs are deduplicated at the adapter, and domain reconciliation provides a second idempotent boundary for cached/optimistic/server timelines.

### Matrix compatibility surface

| Matrix capability | Current adapter behavior |
| --- | --- |
| Authentication | Direct origin or `.well-known` discovery, published OAuth metadata, OAuth browser sign-in and refresh, legacy SSO/CAS, advertised password login, and session validation with `whoami`. OAuth registration and password resets run on the account service. |
| Sync/rooms | Normalizes joined, invited, and left membership. Supports user and public-room directory search, private direct/group creation, joins by alias or ID, invitations, and leaving. Room moderation follows Matrix state. |
| Search/history context | Uses Matrix user/public-room directories for discovery, optional homeserver event search only for server-plaintext content, bounded `/messages` pages for recent-first local indexing, and bounded event context for result navigation. Unsupported server search is a normal provider state; decrypted encrypted-room text is never submitted as a server search query. |
| Blocking/privacy | Reads and writes the global `m.ignored_user_list`, maintains a fail-closed local startup snapshot, filters blocked senders at live/history/context/search/cache boundaries, suppresses blocked invitations and directory results, and prevents direct-room interaction until unblocked. This is not a room ban or content erasure. |
| Messages | Sends/receives text plus Matrix `m.file`/`m.image` attachments. Incoming emote and notice content is normalized; unsupported event/message types remain explicit. |
| Relations | Normalizes replies, replacements, redactions, and annotations. Sends replies, edits of your own messages, permission-gated redactions, and reaction changes. |
| Receipts | Advances the loaded, meaningfully visible main-timeline position while the room/window are active. Ordinary rooms use `m.fully_read` plus an unthreaded public receipt; rooms containing a blocked participant use only `m.read.private` when supported and never fall back to public. Threaded receipts are unsupported. |
| Encryption | Initializes official Rust crypto behind a single-tab store lease, delegates room encryption/decryption, prewarms encrypted rooms, reacts to live trust/backup events, supports incoming/outgoing own-device SAS verification, creates recovery/key backup without replacing an existing setup, and unlocks on-demand history with a recovery key/passphrase when compatible SDK APIs and account state are available. QR verification, device management, and independent cryptographic assurance are absent. |
| Push/notifications | Starts from the SDK's evaluated live-event push action, then applies browser permission, global All/Mentions/Off mode, local quiet hours, per-room override, server mute, own/active suppression, and in-page deduplication. Room Off is synced to a Matrix mute when supported; other Delima policy is local to the browser profile. |
| Media/calls | Uses authenticated Matrix media with client-side attachment encryption in encrypted rooms. Direct calls use Matrix SDK signaling and browser WebRTC. Group calls load the Element Call component with the active Matrix client. |

`src/matrix/workspace.ts` adapts Matrix Spaces, room tags, directories, threads, polls, reporting, profile and device APIs, and push rules for the workspace dialogs. Normal and formatted messages share the controller’s optimistic send and retry path. Voice messages use the normal authenticated attachment path. `workspace-verification.ts` delegates each verification operation to the SDK and keeps QR payloads within the active dialog.

### Room moderation and presence

`src/matrix/moderation.ts` converts current membership and `m.room.power_levels` into permitted member actions and optional staff-only power details. Kick and ban use the Matrix membership APIs. Posting mute adjusts the target's power level and unmute returns the account to the room default. The gateway serializes Delima's moderation writes per room and reads current state before applying a change. The homeserver authorizes the writes. Power-level sync events cause open menus and the moderation panel to recheck permissions. See [Moderate a room](USAGE.md#moderate-a-room).

The controller tracks local activity to derive Idle and suppresses browser alerts in Do not disturb. The gateway maps these choices to Matrix presence and publishes Offline when the block list requires presence protection.

## Blocking and privacy boundary

Matrix names this feature “ignoring”; Delima presents it as blocking. `src/matrix/ignored-users.ts` normalizes the SDK's `m.ignored_user_list` view, and the gateway emits changes from SDK cache, live account-data sync, or a local Settings mutation. The controller stores an account-scoped snapshot in Delima IndexedDB and seeds the gateway with it during restore. Cached block state is merged rather than subtracted before authoritative sync so a slow SDK cache cannot make previously hidden content flash during startup. A local block is applied to the presentation/cache boundary before its server write finishes; a failed write remains an error instead of deliberately revealing the sender again.

SDK-level ignore filtering is not treated as sufficient for historical or persisted data. `src/domain/blocked-users.ts` removes blocked messages, reaction senders, public receipt senders, reply context, presence, typing, stale previews, and conservative unread indicators from normalized application models. The same set is applied to live sync, pagination, bounded history scans, event context, server search, local in-memory timelines, Activity/notifications, directory results, and both Delima-owned IndexedDB databases. Blocking aborts active search backfill, removes the sender's indexed documents, scrubs reconstructible conversation/timeline records, and broadcasts the new set to the other tab. State needed to preserve room and redaction correctness may still be processed without surfacing the blocked sender's message content. Unblocking clears/rebuilds local search coverage so retained content is rediscovered only through the normal visibility, retention, and decryption checks.

Blocked joined direct rooms are non-interactive across the UI, controller, and gateway. The gateway rejects text, retry, edit, redaction, reaction, and attachment sends; the UI/controller remove the composer, invite and message actions, typing, and visibility-receipt paths. Shared rooms remain writable and display a warning. In every room intersecting the block set, outgoing typing is stopped and visibility receipts use only `m.read.private`; lack of that SDK capability fails private rather than emitting a public receipt. Because Matrix cannot suppress presence for one recipient, a non-empty list moves the account's Delima presence offline globally.

A blocked member of a shared room may still see the current account's profile, membership, and messages. The SDK's sync/crypto databases and the homeserver may retain underlying events after Delima removes its local projections. Room admins and moderators can use the kick and ban controls to change room membership.

## Unified search and progressive history indexing

`GlobalSearch` exposes one request/response contract for type-ahead groups and the expanded **People**, **Conversations**, **Messages**, and **Files** tabs. Requests are debounced, cancellable, and sequence-checked so a slow provider cannot replace a newer query. The application parses `from:`, `in:`, `after:`, `before:`, and `has:attachment` qualifiers into the same sender/conversation/date/attachment filters exposed by the UI.

The controller composes providers rather than pretending one Matrix endpoint is universal:

- Known participants plus the Matrix user directory produce people results.
- Joined and archived Delima conversations plus the Matrix public-room directory produce conversation results.
- The local index produces message, link, and attachment-metadata results from both encrypted and unencrypted events.
- Homeserver event search can supplement message/file results only for rooms whose content is already plaintext to that homeserver. Decrypted encrypted-room content is never uploaded or submitted to Synapse for search.

Results use stable person/room/event identities for cross-provider deduplication. Selecting a loaded room/person opens it directly. Selecting a historical message/file asks the gateway for a bounded event context, normalizes/decrypts what is available, merges it into the room timeline, and then focuses the target event. Context navigation remains subject to membership, retention, redaction, key availability, and homeserver/SDK support.

`DelimaMessageSearchIndex` stores one normalized document per stable Matrix event. Fields include room/sender identity and names, body, timestamp, event kind, attachment name/MIME type, link URL, and whether the source event was encrypted. It never stores binary attachment bytes or encryption keys. Upserting the same ID replaces edited terms; redaction removes the document; removing a room deletes its documents and checkpoint. Block changes remove indexed sender documents and every query also applies the current excluded-sender set synchronously, preventing a pending persistence mutation or hydration batch from leaking a stale hit.

At runtime, documents are kept in an in-memory inverted index. Exact/prefix token postings narrow the candidate set before filters and scoring, and a bounded top-hit heap avoids sorting the whole corpus for ordinary result limits. IndexedDB is used for durability, not query-time full scans. Persisted documents hydrate in configurable batches with a main-thread yield between batches; if storage is unavailable, search can continue in memory for the page lifetime.

History coverage grows progressively:

1. Conversation/participant metadata and currently loaded events are searchable immediately.
2. Persisted event documents hydrate without blocking the shell.
3. Background room workers scan bounded Matrix history pages recent-first, decrypt locally when possible, and write documents/checkpoints in batches.
4. Each room checkpoint records the next pagination token, oldest/newest indexed timestamps, event/document counts, decryption failures, and completion. Reload resumes instead of restarting completed work.
5. Live sync, ordinary pagination, edits, redactions, key recovery, room removal, session replacement, and logout incrementally update, retry, stop, or clear the appropriate session-scoped index work.

The UI reports ready/indexing/partial/unavailable state rather than claiming complete history prematurely. Coverage is inherently specific to the account session, browser profile, origin, and device and cannot exceed homeserver retention/visibility or locally available encryption keys.

## Message, relation, and timeline integrity

Outgoing text gets a unique `delima.*` transaction ID. A local optimistic message uses `local:<transactionId>` as its stable presentation identity. When the SDK/server event arrives, `reconcileTimeline` matches event ID, transaction ID, or stable fallback ID, preserves the first rendered key, and adopts the server event ID/status. A retry normally reuses the failed transaction ID so Matrix send semantics remain idempotent.

Timeline normalization accepts text, emote, notice, file, image, encrypted, and redacted events. Unsupported message types remain explicit rather than being interpreted as trusted HTML. Incoming formatted bodies remain untrusted until the application sanitizer converts an allowlisted subset into inert UI segments.

`src/domain/relations.ts` owns reply/edit/redaction/reaction identity and projection. Canonical relation events reconcile by event ID, transaction ID, or stable fallback identity. Only a same-sender replacement can become an edit; a redaction removes effective message content; reactions deduplicate per key/sender; and failed optimistic relations remain recoverable metadata without changing the visible message. Reply previews are inert bounded text and disclose no cross-room target content. Matrix normalization uses per-event semantic caching and indexed relation projection, invalidating only affected events and relation targets as history pages, decryptions, and redactions arrive. Threads and threaded receipts are deliberately separate future models.

Replies and reactions require a canonical sent event. Edits require the current user's sent text or notice. For redacting someone else's message, Delima checks the Matrix SDK's room permissions. Redaction requires confirmation.

## Attachment pipeline

`src/domain/media.ts` validates size, normalizes MIME types and leaf filenames, rejects active-content types, recognizes Matrix content URIs/encrypted-file envelopes, and limits inline previews to AVIF, GIF, JPEG, PNG, and WebP. The composer keeps only the selected browser `File`, a revocable preview URL, and progress/cancellation state; it does not persist local file bytes or provide background resume.

For an encrypted room, `src/services/attachment-crypto.ts` encrypts bytes before `uploadContent`; the homeserver receives an opaque payload and the encrypted room event carries the Matrix `file` descriptor needed by recipients. Downloads resolve authenticated Matrix media, reject invalid descriptors and responses over 100 MiB, decrypt locally when needed, then return a `Blob`. Clear media in a currently encrypted room is rejected unless a timeline paginated to its beginning contains the actual ordered `m.room.encryption` transition after that media event; server-controlled timestamps are not part of this downgrade decision. The timeline creates and revokes an object URL rather than rendering a homeserver URL directly. Unencrypted rooms use ordinary Matrix media and therefore do not gain encrypted-at-rest server storage from Delima.

Delima performs no malware scan, content-disarm, server-side retention control, thumbnail service, or resumable transfer. MIME metadata can be incorrect, so preview eligibility remains intentionally narrow. The attachment package and SDK are dependencies, not an independent Delima cryptographic audit.

## Encryption trust and secret lifetime

`EncryptionTrustService` serializes inspection, verification, recovery setup, and history recovery. Each operation owns an abort controller and token so cancellation or session replacement suppresses stale SDK callbacks. Public state contains only finite posture/progress/error classifications; raw errors, verification payloads, recovery values, and private keys are excluded.

`MatrixEncryptionTrustAdapter` asks the SDK for current-device verification, secret-storage, and key-backup posture without mutating backup state during inspection. SAS verification compares validated emoji and/or decimal values with another own device and consumes a pending same-account request when available. Recovery setup refuses to replace existing secret storage or backup, performs server-requested interactive authorization, requires explicit confirmation that a generated recovery key was saved, and clears raw key bytes. History recovery derives the secret-storage key only inside an operation-scoped broker, loads the backup key, restores the local cross-signing identity when needed, clears derived bytes, and enables SDK on-demand key retrieval. Loaded encrypted events are retried afterward; Delima deliberately avoids a blocking full-account import.

The browser can still expose a deliberately copied/downloaded recovery key through clipboard or filesystem history, screenshots, extensions, or malware. SDK and homeserver API support varies; user-interactive authentication, QR verification, full device lists/revocation, and independent end-to-end security qualification remain future work.

The timeline uses stable IDs, cached per-conversation scroll snapshots, exact height/anchor compensation when older events are prepended, a bounded 320-message render window with explicit expansion, and `content-visibility`. It follows latest only when the reader was near the bottom and otherwise exposes a jump-to-latest affordance. Date seeking iterates 100-event gateway pages with progress and cooperative cancellation.

## Read state and notification separation

Read state and notifications share event facts but have different side effects and remain separate subsystems.

```mermaid
flowchart TD
  Event["Normalized incoming event"] --> Unread["Unread calculation"]
  Event --> Eligibility["Notification eligibility"]
  Visibility["Active room + document/window visibility\n+ message visibility duration"] --> Receipt["Read-receipt decision"]
  Receipt --> Server["Matrix m.fully_read + read receipt"]
  Server --> Unread
  Permission["Browser permission + global/room mode\n+ quiet hours + server mute"] --> Eligibility
  Eligibility --> Browser["Web Notification"]
  Browser -. "never clears" .-> Unread
```

`normalizeMatrixRoom` reads each room's server `m.fully_read` account-data event alongside SDK unread/highlight counters. `src/domain/unread.ts` prefers those server counters unless Delima knows the loaded range after that marker is complete. It excludes the current user's, failed, redacted, unsupported, and event-ID-less messages from local unread inference. Optimistic receipts can reduce local counts only when their event order is known; a later account-data event reconciles the server position after reload or reconnect.

The application coordinator uses the same partial-timeline calculation and non-regressing receipt-decision policy covered by unit tests. Normalized SDK total/highlight counts remain authoritative when the local order is incomplete; a successful optimistic receipt reduces only the eligible loaded events after its known position, rather than blindly clearing the room.

The timeline reports meaningfully visible message IDs. The controller requires the conversation to remain active and the document visible/focused after a 650ms debounce, then sends a receipt for the latest event among those reported visible. Selecting a conversation by itself is not a receipt. Receipt timers and last-successful event IDs are in memory and are cleared with the session.

When a room contains a blocked participant, the controller stops outgoing typing and the gateway requests only `m.read.private`; it does not fall back to a public receipt if that SDK method is unavailable. Blocked direct-room UI does not report visible messages at all. Incoming typing, reactions, and public receipt avatars from blocked accounts are removed before presentation.

The wired browser notification path accepts only live-sync events for which the Matrix SDK's evaluated push actions set `notify`; cached, historical, pagination, reset, redaction, local-echo, and decryption-update paths are excluded. It then checks permission, event identity, prior delivery, sender, global or room mode, highlight state for Mentions only, browser-local quiet hours, room-level server mute detection, supported content, and active visibility. The browser adapter owns the permission prompt and notification object/click callback. Notification decisions never write receipts or unread counts.

Global mode, quiet hours, and room overrides are normalized as untrusted local preference data. A room Off override additionally calls the SDK's room-mute push-rule operation and rolls the preference back if that server update fails. All/Mentions overrides and quiet hours are Delima-local and do not claim to be a general Matrix push-rule editor. Deduplication is in memory and does not coordinate browser tabs or survive reload; delivery stops when the page/sync session is closed.

## Storage and versioning

### Delima database

`DelimaStorage` opens IndexedDB database `delima-matrix-client` at database version 7.

| Store | Key/scope | Content | Durability notes |
| --- | --- | --- | --- |
| `sessions` | Session ID | Server, user/device identity, access token, expiry/use timestamps | Sensitive; one latest session can be restored. |
| `drafts` | JSON pair of session ID and room ID | Up to 100,000 characters and update time | Durable by default; empty text deletes the record. |
| `conversations` | Session + room | Normalized conversation, stable stored position, update time | Replaced as an account-scoped ordered snapshot; encrypted-room message previews are omitted. |
| `timelines` | Session + room | Deduplicated normalized events, optional pagination token, update time | Recent unencrypted working set; defaults to the newest 250 messages. Encrypted-room records are proactively deleted. |
| `metadata` | String key | Non-object string/number/boolean metadata, including the account-scoped blocked-user startup snapshot | General metadata is not removed by an individual account logout; that session's blocked-user snapshot is explicitly removed. |

Records containing application data currently use schema version 1. Database migrations are centralized in `database.ts`: database v2 introduced conversations/timelines; v3 introduced metadata, migrated legacy `homeserverUrl` to `serverUrl`, migrated legacy draft `accountId` to `sessionId`, normalized server URLs, and removed invalid session/draft records; v4 removes any legacy refresh credential; v5 clears the old timeline working set; v6 performs a fail-closed encryption-provenance reset; and v7 clears legacy conversation/timeline projections whose missing sender provenance cannot satisfy the blocked-user startup boundary. Missing indexes are repaired during upgrade. When another tab blocks an upgrade, the older connection closes so migration can finish safely.

All storage calls map browser exceptions into value-free `StorageOperationError` categories. Error objects deliberately exclude tokens, drafts, and message bodies. Account cleanup deletes the session, drafts, conversation cache, and timeline cache in one strict transaction. Cache pruning is explicit; drafts are not age-pruned unless requested.

### Search database

`src/search/database.ts` opens a separate IndexedDB database named `delima-message-search` at database version 2. Version 2 adds a session/sender index for targeted privacy deletion and clears version-1 documents/checkpoints because an upgrade transaction cannot safely reconstruct the account's block list.

| Store | Key/scope | Content | Durability notes |
| --- | --- | --- | --- |
| `documents` | Session ID + stable document/event ID | Plaintext normalized body, sender/room names and IDs, timestamp, message/file/link kind, optional URL/filename/MIME type, encrypted-source flag, normalized tokens, local write stamp | Search projection only; it does not contain complete event state, attachment bytes, or keys. Indexed by session, session/room, and session/timestamp. |
| `checkpoints` | Session ID + room ID | Next Matrix history token, indexed time bounds/counts, scanned/decryption-failure counts, completion/update state | Allows recent-first history backfill to resume and coverage to be reported without claiming missing events were deleted. |

Opening an index starts progressive hydration for that session. Indexed writes are serialized and chunked; tombstone/write stamps prevent stale hydration records from resurrecting an edited, redacted, removed, or cleared document. Storage failure can degrade to a memory-only page-lifetime index unless persistence was explicitly required. Session replacement/logout cancels background work, closes the index, and requests account-scoped search cleanup.

This database intentionally stores plaintext derived from successfully decrypted encrypted-room events. That is a deliberate performance/UX tradeoff, not an extension of Matrix E2EE or a secure-at-rest design. Search never stores encryption keys and never sends those decrypted documents to the homeserver.

### Other browser storage

The official SDK owns separate namespaced IndexedDB stores for sync and cryptographic material. Delima does not duplicate encryption keys or complete decrypted secure timelines into its ordinary stores; the plaintext search projection above is the explicit content-retention exception. Small non-secret presentation preferences such as theme, notification rules, and conversation-pane width use local storage and fall back to in-memory defaults if it is blocked. A pending SSO attempt uses session storage only until its callback is consumed.

IndexedDB is persistence, not a secure enclave. Delima's saved token, drafts, unencrypted-room message cache, and plaintext search database are not application-level encrypted; the risks and deployment requirements are documented in the README and known limitations.

## Performance posture

- `DelimaController` imports the Matrix service only when a real login/restore needs it, and the factory dynamically imports `matrix-js-sdk`; the unauthenticated/server-rendered shell does not boot the SDK or crypto runtime.
- Cached conversations and the last active timeline hydrate before a real session finishes restoring. Other conversation timelines load on demand.
- Initial sync requests 30 events, lazy-loads members, disables presence, and uses chronological pending events. Timeline cache writes deduplicate and cap the default working set at 250 messages per room.
- Search returns already-known conversation/participant and in-memory index matches first. Persisted documents hydrate in yielding batches; in-memory token postings and bounded top-hit selection avoid IndexedDB/full-corpus scans per keystroke. History scanning runs recent-first in bounded pages with per-room checkpoints, abort signals, and limited concurrent/decryption work.
- Conversation rows and expensive derived UI lists use memoization where useful. A single-room update replaces only that room's summary/detail while retaining list order and unrelated object references; full sorting and workspace replacement are reserved for bulk synchronization. Listener registration is centralized; read timers are event-driven and cleared on disposal/logout rather than running continuously, and draft writes begin immediately. Attachment crypto is lazy-loaded only for media operations.
- Timeline virtualization is deliberately deferred until anchor/scroll correctness can be proven. The current build also emits Vite's warning that at least one minified chunk exceeds 500kB; the SDK is lazy-loaded, but authenticated bundle/crypto cost still needs a measured bundle and startup budget before production scale claims.

These are architectural safeguards, not published performance benchmarks. Startup, sync, search hydration/query/backfill, IndexedDB quota growth, idle CPU/memory, hundred-room navigation, long-timeline scroll, and low-end-device targets require repeatable measurements in CI/release QA.

## Error handling and diagnostics

Matrix errors are mapped to finite plain-language codes with a retryability hint. Storage errors expose only a failure category. React error boundaries avoid logging thrown values because SDK exceptions can contain request context and render a reload recovery path without deleting drafts.

Development diagnostics accept a fixed metadata-only event shape for startup, sync, renders, listeners, deduplication, notifications, receipts, and IndexedDB failures. A forbidden-key filter drops fields resembling bodies, content, passwords, tokens, secrets, keys, or credentials. No telemetry leaves the browser.

## Hosting and security boundary

The production Worker wraps Vinext responses with a Content Security Policy, referrer policy, `nosniff`, framing denial, and a permissions policy that disables unused camera, microphone, geolocation, payment, and USB access. The CSP permits Matrix HTTPS/WSS connections and loopback development endpoints. Other hosting environments must provide equivalent tested headers; `next.config.ts` alone does not add them.

The current dependency lock passes production-only and full npm audits with zero reported vulnerabilities. A top-level npm override pins transitive PostCSS to `8.5.20` instead of the older build-time version reached through stable Next. Treat that pin as a reviewed security constraint: re-evaluate it with each Next/Vinext upgrade and remove it only when upstream resolution, both audits, and all validation gates are clean.

Formatted messages are sanitized with DOMPurify using a small tag/attribute allowlist, then represented as React-rendered segments. Links are restricted to HTTP(S); new browsing contexts use `noopener noreferrer`. Avatars are normalized by the SDK and rendered with a no-referrer policy and fixed dimensions. Attachment names/MIME types are normalized, active-content types are refused, authenticated bytes render only through revocable local object URLs, and downloads are bounded.

Delima does not claim independent review of Matrix E2EE, Rust crypto, `matrix-encrypt-attachment`, the homeserver, browser, or endpoint. Recovery secrets are operation-scoped and complete encrypted-room timelines are excluded from Delima's ordinary cache, but the separate search index deliberately persists selected decrypted fields as plaintext. The browser profile remains the security boundary for saved access tokens, drafts, unencrypted cached plaintext, plaintext search documents, notification previews, and SDK sync/crypto stores.

## Test seams

Pure domain functions cover deterministic sorting/query parsing, connection transitions/backoff, send/relation reconciliation, media validation, encryption-trust transitions, notification modes/quiet hours, timeline scrolling, unread/receipt decisions, activity deduplication, and shortcuts. Structural adapters cover discovery, authentication, SDK trust, secret-storage, relation, media, server-search/history-scan, and event-context operations without importing a live server into tests. `fake-indexeddb` exercises both database lifecycles, search hydration/checkpoints/scoping, migrations, pruning, and cleanup. React Testing Library covers controlled UI workflows including abortable grouped/global search. `npm run check` remains the typecheck, lint, unit/integration, and production-build gate.

Playwright is configured for Chromium and starts Delima with development-only demo mode. Ten scenarios exercise the 16 numbered Phase 1 workflow steps plus relation, attachment, onboarding, notification, SAS verification, secure-recovery, multi-year history, and archived read-only journeys. The suite is intentionally separate from `npm run check`. Stage 2 structural tests and demo surfaces do not prove real homeserver, SSO, media, push-rule, or encryption interoperability. Compatibility qualification should use a private deterministic Matrix deployment, never an uncontrolled public server.

## Future desktop wrapper

No desktop wrapper exists, and core code does not import Electron or Tauri APIs. A desktop implementation should treat the current web host as one adapter rather than wrapping privileged APIs directly into React.

Reusable without major rewrite:

- Delima domain models and policies
- The gateway contract, normalization, deduplication, and most Matrix lifecycle logic
- Application view models and most React UI
- Storage record shapes and migration concepts

Replace or extend at the host boundary:

- Browser access-token storage with operating-system credential storage and a narrow privileged IPC API
- Web Notifications with a native notification adapter
- Page-bound synchronization with a background process and an explicit event channel
- Browser navigation with deep-link/protocol-handler routing
- Browser update/deployment behavior with signed packages and automatic updates
- Browser IndexedDB policy with a reviewed desktop cache/encryption strategy

Before choosing Electron or Tauri, build a focused compatibility spike covering the Matrix SDK and crypto WASM/runtime, IndexedDB or replacement stores, background synchronization, notification activation, deep links, automatic updates, memory/idle CPU, code signing, sandbox/IPC security, and packaging complexity. The renderer must never gain broad filesystem or process privileges, and tokens should not cross IPC except through the smallest necessary capability.
