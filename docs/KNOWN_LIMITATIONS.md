# Known limitations

Delima is a browser-first Matrix client with a Phase 1 messaging foundation and an implemented Stage 2 collaboration slice. This document is intentionally conservative: a controlled test, SDK method, extension point, or successful run against one server is not treated as universal Matrix interoperability or independent security qualification.

## Authentication and accounts

- **Discovery is bounded, not magical.** Delima can resolve `/.well-known/matrix/client` from a complete account address, validate the returned homeserver/identity-server URLs, and fall back to the HTTPS account domain. A fallback domain may still not expose the Matrix API, and every browser endpoint must permit Delima through CORS.
- **Browser sign-in follows homeserver capabilities.** Delima supports Matrix OAuth 2.0 authorization-code sign-in with PKCE and dynamic client registration, plus legacy Matrix SSO/CAS and server-advertised providers. OAuth registration and password resets take place on the homeserver’s account site where available. Guest sessions, device-code sign-in, and provider-specific enterprise extensions remain unsupported.
- Password sign-in remains available only when the homeserver advertises `m.login.password`.
- **One restored account.** The data schema is account-scoped and can support safer future switching, but the UI restores one latest session and does not expose multiple accounts or fast switching.
- **Session refresh depends on the sign-in method.** OAuth tokens rotate through the authorization server, and sign-out requests revocation there. Legacy password and SSO sessions require fresh sign-in when their token expires.
- **Account management lives on the homeserver.** Delima links to the advertised OAuth account management page. The client includes device trust controls and current-session sign-out.
- **Browser CORS is required.** A server that works in a native Matrix client may still reject Delima's browser origin. Delima cannot bypass a server or reverse proxy's CORS policy.

## Conversations and membership

- The room browser shows Spaces, favorites, low-priority rooms, and public directory results. Custom folders and arbitrary room sections remain unavailable.
- Delima can search the homeserver user and public-room directories from global search, create private direct/group conversations with optional encryption, invite a selected account into a loaded conversation, and accept/decline invitations from Activity. Availability and results depend on server directory privacy, federation, permissions, rate limits, and the corresponding SDK methods.
- New chats are private by default. Room settings can manage a room address, public listing, avatar, Space-restricted access, and selected action thresholds. Bulk moderation, retention controls, server ACL editing, and cross-room policy lists remain unsupported.
- Room tools includes shared files, pinned messages, threads, polls, and chat export. History and search coverage depend on server retention, access, and locally available keys. Widgets can embed HTTPS URLs in a sandbox and may be blocked by the widget’s framing policy. Matrix widget capability negotiation is unavailable for generic URL widgets.
- Presence and typing are projected only for direct and small rooms (up to ten joined members). Availability remains homeserver/SDK best effort: it is not a guarantee that a person is actively reading Delima, and large-room rosters intentionally do not expand just to paint status dots.

## Blocking and privacy

- Delima maps its **Blocked people** controls to the Matrix account-level `m.ignored_user_list`. A compatible homeserver and SDK account-data sync are required, and another compatible Matrix client can change the same list. Delima retains an account-scoped local snapshot to avoid revealing previously blocked content during startup, then reconciles it with authoritative account data.
- Blocked senders are excluded from live timelines, pagination, event context, server-search/history results, local search, Activity, notifications, directory results, invitation cards, reaction aggregates, receipt avatars, and reply previews. Delima scrubs their reconstructible ordinary-cache and plaintext-search records when a block is learned. This is a client-side privacy projection, not server deletion: events may remain on the homeserver and in SDK-owned sync/crypto storage.
- A blocked joined direct conversation is read-only until unblocked: its composer and send/retry/reply/edit/redact/react/attachment/invite actions are unavailable. A group containing a blocked member remains writable and displays a warning, because blocking does not remove that member from the room.
- Delima suppresses outgoing typing in every room containing a blocked member. Visibility-gated read state in such a shared room uses only `m.read.private` when that SDK capability is available and does not fall back to a public receipt; blocked direct conversations do not emit the UI's visibility receipt. Public receipts and reaction senders from the blocked account are filtered from Delima's display.
- Matrix presence has no per-recipient privacy switch. While at least one account is blocked, Delima publishes the current account as offline globally rather than leaking live presence to a blocked member; this also makes the account appear offline to allowed contacts and can still be affected by another concurrently connected Matrix client.
- A blocked member of a shared room may still see the current account’s profile, membership, state changes, and messages. Blocking preserves prior encryption keys. Members with suitable room permissions can use the room’s remove and ban controls.
- Unblocking can make retained history searchable or visible again after Delima rebuilds local coverage, but availability still depends on homeserver retention/visibility, room membership, loaded context, and encryption keys. A cleared, unavailable, or corrupted browser database can weaken the pre-sync local startup barrier, although the synchronized Matrix ignore list is reapplied when account data becomes available.

## Messages and history

- Delima supports recording voice messages, Matrix polls, and opt-in homeserver link previews. Voice recording depends on browser codecs and microphone permission. Sticker sending and location sharing remain unsupported.
- Attachments are limited to one selected local file at a time and 50 MiB per upload; a homeserver may enforce a smaller limit. Delima refuses downloads over 100 MiB. Selected files, upload progress, and failed upload bytes are not durable across reload, so uploads are not resumable or a background outbox.
- SVG, HTML/XHTML, and JavaScript uploads are rejected. The client plays or previews supported media from local object URLs. Playback depends on the browser’s codec support. Byte-level file inspection, scanning, thumbnail generation, and author-supplied image descriptions remain unsupported.
- The main timeline supports quoted replies. Threads have a separate reply composer and server-backed history. Threaded read receipts and thread-specific notification or unread counts remain unavailable.
- Reactions are grouped and toggleable, with a five-item quick picker and searchable Unicode emoji. Custom emoji, reaction rosters, and reactions scoped to threads remain unsupported.
- Users can edit their own sent text and notice events. Redaction can remove a user's own events or another member's event when the room permits it. Edit history, edit-conflict resolution, and redaction recovery are unavailable.
- Chat export scans up to 2,000 recent events and produces plaintext content. Bookmarks, custom emoji, and scheduled messages remain unavailable.
- Timeline pagination automatically loads near the top and can seek across multiple 100-event pages by date, one year, three years, or the beginning. It can retrieve only history retained and returned by the homeserver; there is no complete local timeline archive. Delima caches a recent deduplicated timeline working set only for unencrypted conversations (250 messages per conversation by default). A separate search database can retain plaintext projections of decrypted secure messages, but it cannot reconstruct the full event/timeline state.
- The UI bounds normal timeline rendering to a 320-message window with explicit earlier/newer expansion and browser `content-visibility`; it is not a variable-height virtualizer. Exact prepend anchors are preserved, but exceptionally large histories and room lists still need broader low-memory qualification.
- Timeline position is remembered in memory for recently viewed conversations, not durably across browser restarts.
- Draft persistence starts an IndexedDB write on every change rather than waiting behind a debounce. Conversation switching and ordinary reload/closure preserve the draft; as with any browser storage, a process crash or forced shutdown can still interrupt an in-flight transaction.
- In unencrypted conversations, cached messages that were still `sending` are recovered as failed after reload and the controller rebuilds retry context from their cached body and idempotent transaction ID. Encrypted optimistic messages are not written into this plaintext application cache. This is not a background or unbounded outbox: storage loss, cache pruning, sign-out, or clearing site data removes available recovery context.
- Server-side edits, replies, redactions, reactions, late events, and local echoes depend on the SDK emitting the expected event/relation identities. Delima reconciles event/transaction IDs and validates same-room/same-sender constraints, but cannot repair malformed, identity-less, or unsupported relation data perfectly.

## Encryption, verification, and recovery

**Encrypted-room support relies entirely on the official `matrix-js-sdk` and its Rust cryptography runtime. Delima does not implement, fork, or replace Matrix cryptography.** If the SDK cannot initialize in the browser, encrypted messaging is unavailable even when unencrypted rooms continue to work.

- Delima detects encrypted rooms, can render/send encrypted events when keys are available, and exposes SDK-reported current-device, secret-storage, and key-backup posture.
- Delima uses the SDK's signed-device isolation mode. Room keys are shared only with cross-signed devices and events from unsigned/unknown sender devices remain secure placeholders; this can make otherwise retained legacy events unavailable until their sender device is trusted.
- Device verification uses the SDK’s QR and emoji/decimal flows. Contact verification is available in two-member rooms. Remote session sign-out depends on the homeserver’s authentication flow. Delima can submit a password when the server offers a compatible password flow, and OAuth-managed sessions can require the homeserver account site.
- Delima can create secure recovery with a generated recovery key when no existing secret storage/backup would be replaced, bootstrap cross-signing/key backup, and unlock an existing trusted backup with a recovery key or compatible passphrase. The SDK then requests message keys on demand as history is browsed; Delima does not start a potentially hours-long full-account backup import. Server/SDK method availability, account state, trusted backup state, interactive-auth requirements, and legacy/alternative backup configurations can cause these operations to be unavailable or fail.
- Recovery restores only keys actually present in a compatible trusted backup. A successful recovery status cannot guarantee that every old event has a recoverable key, and Delima may not distinguish every temporary key delay from permanent loss.
- Recovery inputs and generated/raw key material are designed to remain operation-scoped and out of Delima application state/persistence/diagnostics. Choosing copy/download exposes the generated key to the browser clipboard or filesystem, and screenshots, extensions, malware, or an unlocked endpoint can still capture it.
- Clear attachments sent before a room enabled encryption can be downloaded only after pagination reaches the room beginning and the ordered timeline proves they precede the encryption transition. Delima deliberately rejects ambiguous clear media instead of trusting a server-supplied timestamp.
- Delima has not completed an independent cryptographic/application-security audit or a published real-homeserver/two-device compatibility matrix. Do not interpret the UI's “verified” or “ready” state as an independent attestation of the SDK, attachment library, homeserver, browser, device, or deployment.
- Crypto keys are stored by the official SDK in browser IndexedDB. Browser/SDK/WebAssembly support, storage permissions, private-browsing behavior, and server/device policy can all affect availability.
- End-to-end encryption protects compatible Matrix room-event content and encrypted attachment payloads from the homeserver. Delima excludes decrypted encrypted-room timelines and previews from its ordinary workspace cache, but deliberately stores searchable plaintext projections of successfully decrypted events in a separate local IndexedDB index. The saved session, drafts, search index, unencrypted-room cache, and SDK stores all live inside the browser profile without a Delima application-level at-rest wrapper; unencrypted rooms upload ordinary Matrix media.

## Read state and unread counts

- Delima reads the room's `m.fully_read` account-data position, combines it with SDK total/highlight counts, and advances it with the visibility-gated receipt path. When the marker is outside the bounded loaded timeline, server counts remain authoritative because Delima cannot safely reconstruct the unseen range.
- Delima shows public Matrix receipts as a compact Teams-style “Seen” indicator below the newest outgoing message that each joined recipient has read. It never exposes private receipts, does not render Element-style receipt markers throughout the timeline, and receipt ordering is only as complete as the SDK's loaded public receipt state.
- Main-timeline receipts are intentionally unthreaded. Thread-specific unread state and receipts are not supported.
- Meaningful visibility depends on `IntersectionObserver`, document visibility, and focus signals. Browser bugs, unusual zoom/layout behavior, or rapid navigation may delay a receipt.
- The first-unread divider follows the loaded `m.fully_read` position when present. When the actual marker is outside the loaded window, the divider may identify the first eligible loaded message rather than the absolute first unread server event.
- Live mentions, replies, and notifiable messages add exact-event Activity entries; older summary/unread entries remain conversation-level rather than a complete historical notification log.

## Notifications and background behavior

- Delima uses the browser Web Notifications API. These are **not native desktop notifications** and do not provide OS-level background lifecycle guarantees.
- Permission must be granted for the exact deployed origin and can also be blocked by browser or operating-system settings. Delima cannot change a denied permission.
- Delima installs a notification service worker and supports exact-event navigation from its click payload, but **fully closed-browser delivery remains unconfigured** until the deployment supplies a compatible Matrix push gateway and web-push/VAPID credentials. The static client cannot safely substitute for that server-side component.
- A Web-Locks-backed account leader prevents restored Delima tabs from concurrently syncing or issuing duplicate browser alerts. Browsers without Web Locks still fall back to the SDK's crypto-store protection; they cannot provide the same explicit leader UX. A follower tab is intentionally read-only until it can take over.
- Delima supports global All messages/Mentions only/Off, a recurring quiet-hours window in browser-local time, and per-room Default/All/Mentions/Off overrides. The preferences are local to this browser profile. Room Off also attempts to update the Matrix room mute; the other Delima modes and quiet hours are not synchronized as general account push rules.
- Global notification/quiet-hours preferences are origin-wide rather than account-scoped and are not live-coordinated across open tabs. Delima currently restores only one account, but switching accounts on the same origin retains those browser preferences.
- A live event must be marked notifiable by the SDK’s evaluated push actions before Delima applies local notification settings. The Matrix account panel edits keyword alerts and selected account rules. Sender rules, advanced schedules, and a complete push-rule editor remain unavailable.
- Clicking a browser or service-worker notification focuses/opens Delima and targets its event. The event may still need to arrive through the loaded timeline before Delima can center it; Delima does not yet fetch arbitrary event IDs directly from the server.
- Notification previews contain the normalized message body. Browser/operating-system lock-screen preview settings—not Delima—control who can see that text outside the page; disable Delima notifications or OS previews where this is inappropriate.

## Calls and real-time media

- Direct voice and video calls and screen sharing require a compatible Matrix client at both ends. The browser can reduce a 1080p60 capture request. Device selection uses browser defaults, and Delima has no call history or background ringing.
- Group calls run in-app through the Element Call component. They require a MatrixRTC authorization service and LiveKit backend. [Calling setup](CALLING.md)

## Offline and reconnect behavior

- An already loaded tab can show its in-memory conversations/messages, search locally indexed records, and edit persisted drafts while disconnected. Delima also caches recent unencrypted timelines; secure timelines instead rely on the SDK's separate stores and may need a server round trip after reload even when an indexed plaintext snippet remains available. Delima has no service worker for guaranteed offline application startup, so reopening a closed browser with no network may fail before available storage can be read.
- Neither Delima's recent unencrypted cache, local search index, nor the SDK's stores are a complete history mirror. Rooms or events not previously scanned, profile media, missing encryption keys, and server-authoritative changes remain unavailable offline.
- Offline sends use the Matrix SDK plus Delima's optimistic/failure states. Depending on where the request fails, a send can remain pending or require an explicit retry; recently cached failed sends in unencrypted rooms retain retry context across reload, but Delima does not provide a background or unbounded outbox.
- The SDK owns actual network reconnect scheduling. Delima reflects its state and protects listener/event reconciliation, but it is not a separate background synchronization engine.
- Delima uses a single restored-account sync/notification leader when Web Locks are available. The follower can browse cached content but cannot send until it takes over, and leadership is intentionally scoped to one browser origin/account rather than a cross-device lease.

## Search and activity

- Top-bar search unifies **People**, **Conversations**, **Messages**, and **Files** with scope tabs, ranked snippets, sender/conversation/date/attachment filters, and query qualifiers. Joined/archived conversation metadata and indexed content are local; people and public-room discovery still depend on homeserver directory policy, federation, SDK support, rate limits, and network latency.
- Message, link, and attachment-metadata search becomes progressively complete. Delima hydrates persisted documents in batches and scans retained room history recent-first in the background, so early results can omit older rooms/events while the status reports indexing or partial coverage. Live events update the index incrementally; edits replace stable event documents and redactions remove them.
- Encrypted-history search uses only the plaintext index on this client. Delima never sends decrypted encrypted-room text to Synapse for search. Homeserver event search is used only as an optional supplement for content already plaintext to the server, and a server that disables or poorly implements search can return fewer or slower supplemental results.
- Index coverage belongs to one account session on one browser profile, origin, and device. A new sign-in session, another browser/device, cleared site data, unavailable IndexedDB, or logout can require a fresh scan. When persistence is unavailable Delima can fall back to a memory-only index for the current page, which disappears on reload.
- Delima cannot index events the homeserver no longer retains/returns, rooms the account cannot read, or encrypted events whose keys are missing. Recovery may make a later rescan more complete, but no successful recovery state guarantees all historical keys.
- **Files** searches filenames, captions/message bodies, MIME metadata, and associated links. It does not extract or OCR binary file contents, PDFs, office documents, images, audio, video, compressed archives, or remote link targets.
- Exact-event navigation can fetch a bounded Matrix context around a result, but it can still fail when retention, membership/visibility, redaction, missing keys, or server/SDK capability makes the event unavailable.
- The conversation-pane filter is a substring filter, not a fuzzy/global Matrix query.
- Activity is a derived summary, not a durable audit log. Items may change as unread state is reconciled and are not retained after the underlying condition clears.
- Opening an Activity item can open its conversation, but the current controller does not scroll/highlight the referenced event even when its ID is available.

## Performance qualification

- Delima has no published startup, synchronization, idle CPU/memory, large-room-list, or long-timeline performance benchmark yet. Development diagnostics are local instrumentation, not a production measurement program.
- The Matrix/crypto path is lazy-loaded and the recent cache is bounded, but the current production build still emits Vite's warning that at least one minified chunk exceeds 500kB. Authenticated bundle analysis and further code splitting remain release-hardening work.
- Search keeps normalized token postings in memory so ordinary queries inspect a narrowed candidate set instead of scanning IndexedDB. Persistence hydration and history indexing are batched, checkpointed per room, recent-first, and cooperative with the main thread. This design still needs published measurements for very large accounts, constrained devices, IndexedDB quotas, and homeserver rate limits.
- Conversation lists are not virtualized. Timelines use a bounded render window and `content-visibility`, but extreme datasets still need published performance qualification.

## Web platform and desktop

- Delima is a web application. No Electron/Tauri package, native menu, tray, badge, secure OS credential store, auto-update system, protocol registration, desktop deep link, or background service exists.
- A future desktop wrapper is architecturally planned but not selected. Desktop packaging will require a security and Matrix crypto/runtime compatibility review.
- Mobile browser support is secondary. The narrow layout preserves the core workflow, but touch-specific gestures, mobile push, virtual-keyboard edge cases, and small-screen polish are not complete product commitments.
- Playwright runs controlled Chromium desktop workflows for sign-in, moderation, messaging, history, and other client features. Broader homeserver, browser, mobile, and assistive-technology qualification requires separate testing. Run the browser suite with `npm run test:e2e`.

## Browser storage and local security

- Delima saves an access token, drafts, normalized conversation data, and a recent message/relation/attachment working set only for rooms affirmatively classified as unencrypted by both room state and crypto. Unknown and encrypted rooms have ordinary previews removed and Delima-owned timelines proactively purged; the SDK maintains separate sync and crypto stores. Independently, the `delima-message-search` IndexedDB database stores session-scoped plaintext message text, sender/room names, URLs, filenames, MIME metadata, and room scan checkpoints for both encrypted and unencrypted history. Theme, pane width, notification modes, quiet hours, and room overrides use local storage; a pending SSO state/server uses session storage until callback cleanup. None of these ordinary/search records is encrypted by Delima.
- Same-origin script execution, an XSS vulnerability, a malicious/overprivileged browser extension, malware, an unlocked shared browser profile, or developer tools can expose stored data. A CSP reduces attack surface but cannot make browser storage a secure enclave.
- Sign-out attempts account-scoped Delima, search-index, and SDK cleanup, but a browser crash, blocked/terminated database, storage corruption, or server outage can prevent one part of cleanup. On a shared device, also clear the site's browser data and close the browser profile.
- The Cloudflare Worker and standalone Docker server apply the production security headers. Static-only deployments depend on the host’s header configuration.
- There is no application lock, inactivity timeout, remote wipe, administrative data-retention policy, managed configuration, or OS keychain integration.

## Accessibility

- Delima supplies a strong keyboard/semantic baseline, reduced-motion behavior, forced-colors selected states, and narrow-window layouts. This is not a formal WCAG conformance statement.
- `Ctrl/Command+F` in-conversation-only search is not implemented and therefore is not intercepted; browser Find remains the fallback. Global search is a separate top-bar workflow.
- Large dynamic datasets, screen-reader live-region verbosity, 200%+ zoom, IME behavior, and cross-browser focus handling need continued assistive-technology testing as features grow.
- Attachment previews use the normalized filename as alternative text. Author-supplied descriptions, media captions or transcripts, and call accessibility beyond labeled controls remain unsupported.

## Operational maturity

- Delima has no external telemetry, crash reporting, remote administration console, SLA, migration export, or disaster-recovery service. Development diagnostics stay in the browser and omit content-like fields.
- Development-only demo mode simulates selected UI/lifecycle and Stage 2 surfaces for `example.com` addresses; it does not exercise Matrix networking, SSO, media transfer, push-rule persistence, or cryptography. Automated Matrix tests use structural fakes, so no homeserver/version/provider/media interoperability matrix or controlled two-device crypto-capable end-to-end suite has yet been published.
- Production and development dependency audits have separate scopes. The Docker runtime uses the standalone Next.js output. The full audit also covers the Cloudflare/Vinext toolchain.
- Dependency notices are maintained from package metadata, but every release artifact still needs an automated license/SBOM scan because build tools contain vendored code and platform binaries outside ordinary lockfile entries.

See the [Phase 2 roadmap](PHASE_2_ROADMAP.md) for the proposed order in which these limitations should be addressed.
