# Delima

Delima is a focused, browser-first Matrix client for dependable workplace conversations. It presents Matrix in plain language and uses a familiar top bar, application rail, conversation list, timeline, and anchored composer without copying Microsoft Teams branding or visual assets.

This repository now contains the first Stage 2 collaboration slice, not a full Element replacement. It adds account trust, message relations, secure attachments, Matrix onboarding, unified search, and notification controls to the Phase 1 messaging foundation. Matrix SDK objects still stop at the adapter boundary so a future desktop shell can reuse the application and domain layers.

## Current support

- Safe server-address validation, Matrix `.well-known` account-domain discovery, advertised password/SSO method discovery, password or browser SSO sign-in, saved-session restoration, session-expiry handling, sign-out, and account-scoped local cleanup.
- Direct synchronization with a Matrix server through the official `matrix-js-sdk`, with explicit connecting, connected, reconnecting, offline, sync-error, and expired-session states.
- A conversation list with joined rooms, invitation state, and retained left-room history in a separate Archived view, plus avatars, previews, timestamps, unread and mention indicators, draft and failed-send indicators, local filtering, and local conversation/participant search.
- One Teams-style global search for **People**, **Conversations**, **Messages**, and **Files**, with scope tabs, sender/conversation/date/attachment filters, query qualifiers, ranked snippets, and exact-event navigation. Joined and archived conversation metadata is searched locally; homeserver user/public-room directories expand discovery when supported.
- A local Activity view assembled from mentions, unread conversations, failed sends, connection problems, and invitations, including invitation accept/decline actions when the server exposes them.
- Matrix user-directory search, private direct/group conversation creation with optional encryption, and invitations from the conversation details surface.
- Plain-text and a restricted set of sanitized formatted messages, relation-aware replies with loaded-parent navigation, edits, confirmed redactions, grouped reactions, consecutive-message grouping, date/new-message separators, automatic near-top history loading, multi-page **Go to date** navigation (including one year, three years, or the beginning), stable scroll restoration, and jump to latest.
- Text/reply sending and relation actions with optimistic state, transaction-ID reconciliation, duplicate prevention, visible failure states, and idempotent retry for ordinary failed sends.
- Matrix-hosted file and image attachments with progress/cancel handling, authenticated download, safe local object-URL previews for a small image allowlist, and attachment encryption/decryption for encrypted rooms. Uploads are limited to 50 MiB by Delima; downloads larger than 100 MiB are rejected.
- One persisted draft per conversation, light/dark/system themes, a persisted resizable conversation pane, and a single-pane narrow-window layout.
- Centralized unread reconciliation using server counts and optimistic local receipts, plus a visibility-, focus-, and active-conversation-gated `m.fully_read`/read-receipt update after a short debounce.
- Live availability and typing for direct and small-group conversations, plus compact Teams-style “Seen” avatars under the newest outgoing message each recipient has read. Receipt state remains separate from unread state and is never stored as a stale timeline cache.
- Account-wide Matrix blocking through `m.ignored_user_list`, with exact account-address management in Settings, privacy filtering across live and historical content, cache/search scrubbing, blocked-direct interaction restrictions, and explicit shared-room warnings. See [Blocking and privacy](#blocking-and-privacy).
- An explicit browser-notification permission flow with global All messages/Mentions only/Off modes, local recurring quiet hours, and per-conversation overrides. One tab is elected to synchronize and alert for a restored account; delivery still suppresses own messages, active visible conversations, and server-muted rooms.
- Encrypted-room detection/decryption plus live trust updates, incoming/outgoing own-device SAS verification, guarded secure-recovery setup, and on-demand key-backup/history recovery through the official Matrix SDK when the required crypto capabilities and account state are available. See [Encryption and account trust](#encryption-and-account-trust).
- Keyboard-accessible navigation and native/semantic controls with visible focus, reduced-motion, and forced-colors support.

## Intentionally deferred

Delima still does not include registration/password reset, multiple active accounts, application lock, a general public-room browser or direct alias joining, Spaces, threads, pins/shared-files views, calls, screen sharing, native notifications, or background synchronization after the browser closes.

Stage 2 support remains intentionally bounded. Verification is SAS-based and does not provide a complete device/session manager; relation actions are not threads or moderation tooling; media has no malware scanner or resumable outbox; and SSO, directory, invitation, recovery, push-rule, and media behavior can vary by homeserver and SDK capability. The complete list is in [Known limitations](docs/KNOWN_LIMITATIONS.md), and remaining work is ordered in the [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md).

## Prerequisites

- Node.js `>=22.13.0`
- npm (the version bundled with a supported Node release is suitable)
- A modern browser with IndexedDB, WebAssembly, and the APIs required by `matrix-js-sdk`
- For real accounts, a Matrix server reachable from the browser over HTTPS and configured to allow the Delima web origin

## Development setup

```bash
git clone <repository-url>
cd "Matrix Client 1.0"
npm ci
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Edit `.env.local` as needed; never put passwords, access tokens, recovery keys, or other secrets in `NEXT_PUBLIC_*` variables.

For the Playwright harness, install its pinned Chromium build once:

```bash
npx playwright install chromium
```

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_DELIMA_DEFAULT_SERVER` | No | Empty | Prefills the login form with a full Matrix server origin such as `https://matrix.example.com`. Invalid or insecure remote values are ignored. |
| `NEXT_PUBLIC_DELIMA_ENABLE_DEMO` | No | `false` | Enables controlled demo/test fixtures for `example.com` server addresses only when `NODE_ENV` is not `production`. The Playwright server configuration sets this to `true`. |

Both variables are compiled into browser code. They are configuration, not secret storage. Remote server addresses must use HTTPS; HTTP is accepted only for loopback development addresses.

### Controlled demo mode

Demo mode supports browser QA and the controlled end-to-end suite; it is not a Matrix compatibility test. Start it explicitly:

```bash
NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true npm run dev
```

At the login screen use `https://matrix.example.com`, any non-empty test username, and a disposable non-empty password. The password is ignored by the controlled fixture and is never sent to a server. Demo data exercises the Phase 1 lifecycle plus representative Stage 2 relation, attachment, invitation, notification, account-trust, multi-year history, and archived-chat UI. A message containing `needs retry` intentionally enters the failed-send path. Demo behavior does not prove Matrix protocol, homeserver, media, SSO, or cryptographic interoperability.

The gate is compiled out whenever `NODE_ENV=production`; it also requires an `example.com` hostname. Keep the variable `false` in ordinary development against real servers, never enter real credentials while testing fixtures, and sign out/clear site data before switching between demo and real-account QA.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vinext/Vite development server on port 3000. |
| `npm run build` | Create and validate the production build. |
| `npm run start` | Serve the previously built application. |
| `npm test` | Run the Vitest unit/integration suite once. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Run ten Playwright Chromium scenarios against an automatically started controlled demo server. |
| `npm run typecheck` | Run strict TypeScript checking without emitting files. |
| `npm run lint` | Run ESLint. |
| `npm run check` | Run typecheck, lint, unit tests, and the production build in sequence. |
| `npm audit --omit=dev` | Audit the production dependency graph. |
| `npm audit` | Audit the complete production/development dependency graph. |

The Vitest suite uses fakes, `fake-indexeddb`, jsdom, and controlled SDK structures; it does not depend on a public Matrix server. The current baseline is 311 passing tests across 30 files. `npm run check` runs typecheck, lint, the unit/integration suite, and a production build. Playwright is intentionally separate from `check`: its ten scenarios cover the 16 numbered Phase 1 workflow steps plus relations, attachments, directory/room/invitation workflows, notification controls, SAS verification, recovery-key setup, multi-year history navigation, and archived read-only chats. Neither structural fakes nor demo-mode Playwright replace a controlled real-homeserver/crypto interoperability suite.

## Connect to a Matrix server

1. Enter a full Matrix account address such as `@alex:example.com` and choose **Find sign-in options**. Delima attempts Matrix client discovery for that account domain. You can instead enter the exact homeserver origin in the **Server address** field.
2. Review the discovered homeserver and any warning. Discovery safely falls back to the HTTPS account domain when `.well-known` is missing or invalid; that fallback is not guaranteed to be the actual Client-Server API origin.
3. Choose an advertised SSO provider, or enter a password when the homeserver advertises `m.login.password`.

Delima infers `https://` when a scheme is omitted and reduces the server value to its origin. It rejects embedded credentials, non-HTTP schemes, and remote plain HTTP. `http://localhost`, loopback IPv4, and `http://[::1]` are allowed for local development.

Delima connects directly from the browser to the discovered or entered Matrix origin. SSO uses the homeserver-advertised Matrix SSO/CAS flow, verifies a per-attempt return state, exchanges the single-use login token, and removes callback parameters after processing. Delima does not claim support for every provider-specific OIDC extension or enterprise identity policy. Password, SSO, discovery, media, and sync all still require browser CORS and compatible homeserver endpoints.

After sign-in, Delima stores the access-token session and a bounded workspace cache in browser IndexedDB so it can restore promptly. Decrypted timelines and message previews from encrypted conversations are deliberately excluded from the ordinary workspace cache; the official SDK retains its separate sync and crypto stores. For fast encrypted-history search, Delima deliberately maintains a separate session-scoped `delima-message-search` IndexedDB database containing normalized **plaintext** message text, sender/room names, links, and attachment metadata after events have been decrypted on this device. Delima does not request or retain refresh tokens; if an access token expires, the user signs in again. Signing out asks the server to invalidate the session and removes that account's Delima, local search, and Matrix SDK stores when browser storage is available.

## Encryption and account trust

Delima initializes the official Matrix SDK's Rust cryptography support, keeps its SDK-managed crypto store in IndexedDB, detects encrypted conversations, and renders decrypted events when the device has the required keys. Encrypted events without available keys remain visible as clear, non-plaintext placeholders instead of being silently hidden. Room-event encryption and cross-signing/key-backup operations are delegated to the SDK; Delima does not invent an alternative end-to-end encryption protocol.

Settings exposes the current device, secret-storage, and key-backup posture when the SDK can inspect it, and refreshes that posture when Matrix reports device, cross-signing, or backup changes. Users can compare an emoji/decimal SAS with another own device whether approval starts here or on the other device, create recovery only when doing so will not replace an existing identity, secret storage, or backup, or unlock existing secret storage with a recovery key or passphrase. Delima configures the SDK's signed-device isolation mode: keys are shared with, and events decrypted from, cross-signed devices. Password-based homeserver authorization is requested only when the server challenges a signing-key upload. Trust operations are cancellable; recovery credentials are passed only through the active operation and are not stored in Zustand, Delima IndexedDB, local storage, URLs, or diagnostics. Generated keys can be copied or downloaded only through an explicit user action, after which Delima discards its reference.

History recovery intentionally unlocks the trusted backup key and lets the SDK fetch/decrypt required sessions as older pages are browsed. It does not block the UI on a full-account backup import, which can be very large. Delima paginates 100 events at a time with bounded decryption concurrency, coalesces concurrent requests per room, retries already loaded encrypted events after recovery, and keeps rendered DOM work bounded while preserving exact scroll anchors. Retained left rooms appear under **Archived** and remain read-only.

These flows depend on homeserver account data, an available second device for SAS, compatible SDK crypto APIs, trusted key backup, server retention, room membership, sender-device signatures, WebAssembly, and IndexedDB. Delima holds a lifetime browser lock for an account/device crypto store so two tabs cannot concurrently open the SDK's single-writer database. Delima does not offer QR verification, a full device/session list, administrative device revocation, or an independent cryptographic/security audit. A successful UI state is the SDK's reported account posture, not a guarantee that every historical event can be decrypted. The saved access token, drafts, unencrypted-conversation cache, and plaintext local search index are not application-level encrypted at rest; see [Security and browser storage](#security-and-browser-storage).

## Blocking and privacy

Delima presents Matrix's global `m.ignored_user_list` account data as **Blocked people** in Settings. Changes are made with an exact Matrix account address such as `@name:example.org` and synchronize through the homeserver to clients that support the same account-data feature. Delima also keeps an account-scoped local snapshot as a startup privacy barrier, so a previously blocked sender is not briefly revealed while the SDK is still restoring account data.

Blocking hides the sender's live, paginated, context-loaded, and cached messages; reactions and public receipt avatars attributable to that sender; reply previews that would quote them; invitations, Activity/notification items, directory results, and global-search results. Delima removes that sender's documents from the local plaintext search index and scrubs reconstructible conversation/timeline cache data. Search and timeline paths continue to check the active block set so an older asynchronous read cannot reintroduce filtered content. Unblocking clears and rebuilds affected search coverage; content can reappear only when it is still available under room history, retention, membership, and encryption-key rules.

A joined direct conversation with a blocked counterpart is non-interactive: Delima disables its composer, attachment sending, retry, reply, edit, redaction, reaction, invitation, typing, and read-receipt actions until the account is unblocked. A shared group conversation remains usable because the blocked account is still a room member; Delima displays a warning before the user posts. In any room containing a blocked member, Delima suppresses outgoing typing and uses only a private `m.read.private` receipt when the SDK supports it rather than falling back to a public receipt. Matrix presence cannot be hidden from only one account, so Delima advertises the current account as offline to everyone while its block list is non-empty.

**Matrix blocking is not a room access-control rule.** It does not kick, ban, redact, revoke encryption keys, or stop a blocked member of a shared room from seeing the current account's membership/profile information and messages sent to that room. The homeserver and the Matrix SDK's own sync/crypto stores may still retain underlying events; Delima's policy hides and removes reconstructible local projections rather than claiming server-side erasure. Use room membership and moderation controls in a capable administrative client when someone must actually lose room access.

## Attachments

Delima sends Matrix `m.file` and `m.image` events through the selected homeserver's media repository. In encrypted rooms, the file bytes are encrypted before upload and the decryption metadata remains in the encrypted room event; downloads use an authenticated Matrix media URL, validate the encrypted-file envelope, decrypt locally when required, and expose only a short-lived object URL to the UI. A clear historical attachment in a room that later enabled encryption is accepted only after the fully paginated causal timeline proves that event precedes the actual encryption transition; timestamps are never trusted for this decision, and ambiguous clear media fails closed. This protection applies to compatible encrypted rooms and is not a claim that the homeserver, browser, endpoint, or library stack has been independently audited by Delima.

Delima rejects empty files, uploads over 50 MiB, and active-content types such as SVG, HTML, XHTML, and JavaScript. The homeserver may enforce a smaller limit or reject a type. Downloads over 100 MiB are refused. Only AVIF, GIF, JPEG, PNG, and WebP render inline; other accepted files remain explicit downloads. There is no malware scanner, resumable/background upload, durable local upload queue, user-authored image alt-text field, or generated thumbnail pipeline.

## Browser notifications

Notification permission is requested only after the user chooses the setup action in Settings. Users can choose All messages, Mentions only, or Off globally; add a recurring quiet-hours window in the browser's local time; and choose a per-conversation override. Delima persists these preferences for this browser profile. A room-level Off override is also written as a Matrix room mute when the homeserver/SDK supports that operation; All/Mentions and quiet hours remain Delima-local policy.

Only newly received live-sync events whose Matrix SDK push actions request notification remain eligible. Delima then applies its selected mode, highlight/mention state, quiet hours, server mute state, active-reading suppression, own-message suppression, and page-session deduplication. Historical sync and pagination events never notify. Notification decisions do not change unread counts or read receipts.

Delima installs a small service-worker receiver that can show a standards-compliant push and deep-link to the exact Matrix event. One restored account gets one Web-Locks-backed sync/notification leader; a second tab stays read-only and can take over after the first closes. Fully closed-browser delivery still requires the deployed Delima origin to have a Matrix push gateway and web-push credentials—this static client cannot create those deployment-side credentials or a pusher by itself. Without that configuration, Delima clearly labels background delivery as unconfigured instead of claiming it works.

## Unified search

The top bar searches people, conversations, messages, links, and attachment metadata from one surface. Results can be narrowed with the **People**, **Conversations**, **Messages**, and **Files** scopes or filters such as sender, conversation, date range, and attachment presence. Query qualifiers such as `from:`, `in:`, `after:`, `before:`, and `has:attachment` provide the same filters without leaving the keyboard.

Delima answers encrypted-content queries from a local plaintext index; decrypted text is never uploaded to Synapse for search. The Matrix user directory and public-room directory may be queried for people/conversation discovery, and homeserver event search may supplement results from rooms whose content is already plaintext on that server. Unsupported or disabled server search degrades to local results rather than blocking the search surface.

Index hydration and history scanning are progressive and recent-first. Search is usable immediately with conversation metadata and whatever records are already in memory, while bounded background pages decrypt/index older events and persist per-room checkpoints without blocking the timeline. The hot index is an in-memory token/postings structure, so ordinary queries avoid an IndexedDB scan; persisted records hydrate in batches that yield to the UI. Live events, edits, and redactions update or remove stable event documents incrementally.

Search completeness is local to the current account session, browser profile, origin, and device. A fresh browser/device or cleared site data must build its own index. Events unavailable because of server retention, room visibility, or missing encryption keys cannot be indexed. **Files** searches filenames, captions/message bodies, MIME metadata, and links—not the binary contents of documents, images, audio, or archives.

## Offline behavior

An already loaded Delima tab keeps its in-memory workspace usable when the network drops. Delima also persists conversation summaries, drafts, a bounded recent timeline for unencrypted conversations, and the separately scoped plaintext search documents already indexed on this device. Encrypted timelines are rebuilt from the official SDK's separate sync/crypto stores and the server rather than duplicated as complete decrypted timelines in Delima's ordinary cache, so opening secure history after a reload still depends on SDK storage and connectivity even when indexed snippets remain searchable. The connection indicator does not label the app connected until the Matrix SDK reports a ready sync. Draft changes continue to persist when IndexedDB is available.

An offline send receives an optimistic local state and may remain pending or become failed depending on the SDK/network failure; a failure can be retried with the same idempotent transaction ID after connectivity returns. In unencrypted conversations, cached `sending` events are recovered as failed after reload and Delima rebuilds their retry request from the account-scoped cached message and transaction ID. Encrypted optimistic messages are not duplicated into that plaintext application cache. This is still a bounded recent cache rather than a background outbox: browser storage loss, cache pruning, sign-out, or clearing site data removes available recovery context. Delima and the Matrix SDK reconnect without intentionally duplicating application listeners, and incoming events are reconciled by event or transaction ID.

The Delima-owned timeline cache is a recent working set for rooms that both Matrix room state and the crypto store affirmatively classify as unencrypted, not a complete archive (at most 250 messages per conversation by default). Unknown or encrypted rooms fail closed: previews are omitted and timeline rows are purged. Secure-room history stays in memory while active and otherwise relies on the SDK/server path. Older history and missing encryption keys still require the server. Delima does not yet ship a service worker for offline application startup, so reopening a fully closed browser while offline is not guaranteed even when data was previously cached.

## Architecture overview

Delima uses React 19 and the Next App Router, built through Vinext/Vite for a Cloudflare Worker deployment. The browser communicates directly with the selected Matrix server; Delima has no application server that proxies credentials or messages.

- `src/matrix/` is the only low-level Matrix adapter. The SDK is dynamically imported by the factory, raw SDK events are normalized, and one event bridge owns listener attach/detach.
- `src/domain/` contains framework-independent models and pure reliability rules for room ordering/search, connection transitions, timeline/relation reconciliation, attachment validation, encryption-trust state, read state, notification modes/quiet hours, activity, and shortcuts.
- `src/search/` owns the session-scoped plaintext message/file/link index, progressive IndexedDB hydration, in-memory token postings and ranking, snippets, and per-room backfill checkpoints.
- `src/storage/` owns the versioned Delima IndexedDB schema, migrations, account-scoped persistence, cache pruning, and cleanup. The Matrix SDK maintains separate account/device-scoped sync and crypto stores.
- `src/application/delima-controller.ts` owns boot/login/restore/sync coordination, cache hydration, sends/retries, drafts, read receipts, notifications, preferences, and cleanup. The rest of `src/application/` maps domain state into SDK-independent UI view models; Zustand holds the current application snapshot, not raw Matrix SDK objects.
- `src/services/` contains the encryption-trust coordinator, attachment cryptography boundary, browser notification adapter, and development diagnostics.
- `src/ui/` contains the controlled React shell and CSS Module design system; UI components receive plain view models and actions.
- `worker/` supplies the Vinext entry point and production-oriented security headers for the Cloudflare deployment.

See [Architecture](docs/ARCHITECTURE.md) for state ownership, persistence/versioning, SDK isolation, and the future desktop seam. See [Design system](docs/DESIGN_SYSTEM.md) for the interaction and visual rationale.

## Accessibility

The primary sign-in, navigation, search, conversation, timeline, composer, settings, and sign-out paths use keyboard-reachable native controls. Delima includes visible `:focus-visible` rings, labeled navigation/search/listbox/log regions, status and alert announcements, arrow/Home/End movement where appropriate, non-hover retry actions, reduced-motion handling, forced-colors selected states, and a single-pane layout that remains usable at narrow widths and high browser zoom.

Important shortcuts are documented in [Design system: keyboard shortcuts](docs/DESIGN_SYSTEM.md#keyboard-shortcuts). Accessibility support is a maintained engineering constraint, not a certification claim; broader screen-reader/browser combinations and full 200% zoom regression coverage remain ongoing test work.

## Security and browser storage

- Server addresses are normalized to a safe HTTP(S) origin; remote HTTP, embedded credentials, control characters, paths used as credentials, and non-web schemes are rejected or removed.
- Matrix credentials and messages go directly from the browser to the selected server. Passwords are not persisted by Delima and sensitive values are excluded from application diagnostics.
- Formatted Matrix HTML is sanitized with DOMPurify and converted into a small inert segment model. Only `http:` and `https:` links are rendered as links, and new contexts use `noopener noreferrer`.
- The Cloudflare Worker response sets a Content Security Policy, framing denial, `nosniff`, a restrictive permissions policy, and strict-origin referrer behavior. A different hosting target must reproduce and test equivalent headers.
- Delima does not design its own encryption protocol. Encrypted-room behavior, cross-signing, secret storage, and key backup are delegated to the official Matrix SDK; the Apache-2.0 `matrix-encrypt-attachment` package implements the Matrix encrypted-attachment envelope. This architecture is not a claim of an independent cryptographic audit.
- Recovery credentials and generated raw keys are operation-scoped. Derived/raw secret-storage key bytes are cleared when an operation finishes; recovery values are intentionally excluded from application state, persistence, URLs, and diagnostics. Copying or downloading a recovery key transfers responsibility to the clipboard/file environment selected by the user.
- Media names and MIME types are normalized; active-content types are refused, authenticated remote bytes become local object URLs, and object URLs are revoked. Delima does not perform malware/content scanning.
- The current lockfile reports zero vulnerabilities from both `npm audit --omit=dev` and full `npm audit`. `package.json` overrides transitive `postcss` to `8.5.20` because the stable Next dependency path otherwise pins an older affected build-time release; remove the override only after an upstream Next/Vinext upgrade resolves to an audited safe version and the complete validation/build suite passes.

The web security boundary is still the browser profile. Delima stores the access-token session, drafts, conversation snapshots with encrypted-room previews removed, and recent message/attachment data for unencrypted conversations in its ordinary IndexedDB cache. It also stores a separate plaintext local-search projection of successfully decrypted message text and attachment/link metadata, including encrypted-room content, to make repeated search fast. The official Matrix SDK separately stores sync state and cryptographic material in IndexedDB. Theme, notification rules, and pane preferences use local storage, and a pending SSO attempt uses session storage until its callback is consumed. These records are not encrypted by Delima. JavaScript executing on the same origin, a compromised browser/extension, malware, or another person with access to an unlocked browser profile may be able to read them. Browser notifications also pass a message preview to the browser/operating system, whose lock-screen preview policy Delima cannot control. Use HTTPS, a dedicated trusted origin and device, operating-system disk encryption, a strong browser profile, and sign out/clear site data on shared systems. A future desktop wrapper is expected to move credentials into operating-system secure storage, but desktop packaging alone will not automatically encrypt all cached or indexed content.

## Troubleshooting

### The server address is rejected

Use the server's full HTTPS origin, without an account name or password. Remote `http://`, `matrix://`, and URLs containing embedded credentials are intentionally rejected. Only loopback development servers may use HTTP.

### Sign-in fails even though the credentials work elsewhere

Use **Find sign-in options** with a complete Matrix account address and review the discovered server. If `.well-known` is absent or points somewhere unusable, enter the actual Matrix Client-Server API origin explicitly. Confirm that the server advertises the chosen password or SSO flow, that the SSO return origin matches Delima, and that browser CORS permits Delima. Check the plain-language error and optional technical code; Delima intentionally strips secrets and removes the single-use SSO token from the URL after processing.

### Delima remains on Connecting or shows a sync problem

Check browser network access, server availability, CORS, and any reverse proxy timeouts affecting Matrix `/sync` requests. Use the visible retry action. If the session has expired, sign in again rather than repeatedly retrying.

### Conversations or drafts do not restore

IndexedDB may be blocked, unavailable in a private-browsing mode, full, or cleared by browser policy. Allow site storage and reload. If the app reports an unrecoverable local-storage failure, sign out and clear this site's data; this removes the local session and cache and requires a fresh sign-in.

### An encrypted message cannot be opened

Leave Delima connected briefly so the SDK can receive keys. If the placeholder remains, open Settings and review device/recovery status. Verify the current device against another trusted own device, or use **Recover secure history** with the account's recovery key/passphrase when available. A successful recovery can restore only keys present in a compatible trusted backup; repeated reloads cannot manufacture missing keys.

### An attachment cannot be sent or opened

Check the 50 MiB upload limit, file type, homeserver media limit, CORS/media authentication policy, and available network/storage memory. Delima deliberately refuses active-content types and downloads over 100 MiB. An encrypted attachment also requires intact Matrix encrypted-file metadata and compatible local decryption support. Cancelled or interrupted uploads are not resumed in the background; select the local file and try again.

### Notifications do not appear

Check Delima Settings, the browser's site permission, operating-system notification settings, and whether the page is still open. Notifications are intentionally suppressed for the active visible conversation, muted conversations, and the current user's own events. Fully closed-browser delivery is unsupported.

### Playwright cannot launch Chromium or a scenario fails

For a missing browser binary, run `npx playwright install chromium`, then retry `npm run test:e2e`. The configuration starts its own development server with deterministic demo mode enabled. On a scenario failure, inspect the Playwright trace retained for the failed test and the failure screenshot before rerunning; the suite must not be pointed at an uncontrolled public Matrix server.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md)
- [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md)
- [Third-party licenses](docs/THIRD_PARTY_LICENSES.md)

## Third-party licenses

Delima's direct runtime and development dependencies use permissive or file-level copyleft licenses, including MIT, Apache-2.0, ISC, DOMPurify's `(MPL-2.0 OR Apache-2.0)`, and Wrangler's `(MIT OR Apache-2.0)`. Exact package versions, declared license identifiers, links, and distribution notes are recorded in [Third-party licenses](docs/THIRD_PARTY_LICENSES.md).

The repository currently declares `"private": true` and does not include a project `LICENSE` file. Do not infer a license for Delima's own source code from its dependencies.
