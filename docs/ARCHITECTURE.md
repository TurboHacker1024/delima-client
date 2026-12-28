# Delima developer guide

## Setup and testing

Follow the [local setup](../README.md#run-locally) first. Use Node.js 22.13.0 or newer for the commands below.

| Task | Command |
| --- | --- |
| Run the development server | `npm run dev` |
| Try the demo without a Matrix account | `NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true npm run dev` |
| Check types, lint, run unit tests, and build | `npm run check` |
| Install Chromium once, then run browser tests | `npx playwright install chromium` then `npm run test:e2e` |
| Build and serve with Vinext | `npm run build` then `npm start` |
| Build the standalone Next.js app used by Docker | `npm run build:container` |

For the development demo, enter `https://matrix.example.com`, username `alex`, and password `demo-password`. Use these sample credentials only. The demo uses fixtures. The Chromium suite also tests OAuth with mocked endpoints. Neither requires a live Matrix account.

The sign-in fields start empty. Enter a Matrix account address or homeserver to find sign-in options. Keep credentials out of public build settings.

Use HTTPS and preserve the public host and scheme behind a reverse proxy. The Cloudflare Worker and standalone Next.js server both use [the shared security headers](../src/config/security-headers.ts). The browser connects directly to the homeserver, which must allow cross-origin requests.

The Cloudflare Worker is configured in `wrangler.jsonc`. Cloudflare Workers Builds watches `main` in `TurboHacker1024/delima-client`, builds with `npm run build`, and deploys the generated Worker and assets with `npx wrangler deploy`. The production custom domain is `app.delima.im`; the Worker also enables `workers.dev` and preview URLs. Keep deployment credentials in Cloudflare, never in the repository.

## Where to make changes

| Area | Files |
| --- | --- |
| Hosting and metadata | `app/layout.tsx`, `worker/index.ts`, `next.config.ts`, `vite.config.ts` |
| UI, themes, keyboard shortcuts | [UI integration](../src/ui/INTEGRATION.md), `src/ui/` |
| Session and chat state | `src/application/delima-controller.ts`, `src/application/delima-store.ts` |
| Matrix sync and events | `src/matrix/gateway.ts`, `event-bridge.ts`, `normalize.ts`, `operations.ts` |
| Message rules, unread counts, notifications | `src/domain/`, `src/services/` |
| IndexedDB, search, and migrations | `src/storage/`, `src/search/` |

The controller owns the gateway, subscriptions, and persistence. Pass normalized view models and actions to React. Keep SDK objects out of the Zustand store.

## Matrix sessions

- `src/matrix/discovery.ts` resolves full Matrix IDs through `/.well-known/matrix/client`. For explicit server addresses it tries the supplied API first, then checks for a delegated homeserver if needed.
- `src/matrix/factory.ts` creates SDK clients on demand. Sync and crypto stores are scoped to the server, user, and device. A successful connection does not guarantee crypto initialized.
- `src/matrix/oauth.ts` handles dynamic client registration, the authorization code flow with PKCE, refresh token rotation, and revocation. OAuth and legacy SSO use session storage for pending sign-in state. Legacy SSO/CAS exchanges a single-use login token. Password and legacy SSO sessions require a new sign-in after expiry.
- On restore, Delima can show cached data while validating the session with `whoami`. With Web Locks, one tab leads sync and alerts. Other tabs can browse cached content until they take over.
- The gateway attaches the event bridge before starting sync. It requests 30 timeline events by default and loads room members lazily. Only SDK `PREPARED` or `SYNCING` states indicate a live connection.
- Signing out requests invalidation or OAuth revocation, stops sync, and attempts to remove session data, the search index, and SDK stores. If cleanup fails, clear the site’s browser data.

## Blocking

The gateway reconciles the cached block list with Matrix `m.ignored_user_list`. Filtering applies to timelines, replies, reactions, receipts, search, Activity, invitations, and alerts. Blocking removes the sender’s local search documents and cached messages. It does not erase server events or revoke access to shared rooms.

Blocked direct chats become read-only. Shared rooms remain writable, but Delima suppresses typing and requests only private receipts where supported. Presence follows the selected account status even while the block list is unknown or nonempty; blocked users may still see it depending on the homeserver.

## Messages and media

- Reconcile optimistic sends using event IDs and transaction IDs. Reuse the original transaction ID for retries. Apply edits only from the original sender. Remove redacted content from the timeline and search.
- The composer suggests local participants and recent senders while loading the room roster. It inserts Matrix IDs. The adapter builds `m.mentions` for sends and edits.
- Keep message IDs stable. The timeline renders a window of up to 320 messages and loads history in pages of 100. It preserves a visible message when older events arrive. A ResizeObserver watches the list and viewport so size changes keep readers at the bottom only if they were already there.
- Validate files in `src/domain/media.ts`. Encrypted rooms use `src/services/attachment-crypto.ts` before upload and after download. Clear media in an encrypted room requires a complete timeline proving the media predates encryption. Revoke preview URLs after use.
- Read receipts require an active, focused chat and visible messages after a 650 ms delay. Notifications separately apply SDK push actions, browser permissions, room settings, and quiet hours. A notification click targets the event when available.

## Recovery

Use `EncryptionTrustService` for verification, backup setup, and recovery. Keep passwords, keys, and verification codes out of application state, diagnostics, URLs, and ordinary storage. The SDK manages its own crypto store.

Setup preserves existing backups. For a locked backup, show the supported recovery methods at sign-in and when an encrypted chat opens. Prefer the decryption password when available. After unlock, retry loaded messages in the background, starting with the active room. The SDK requests other keys on demand.

## Storage and search

| Store | Contents |
| --- | --- |
| `delima-matrix-client` (IndexedDB v7) | Session credentials including OAuth refresh tokens, drafts, conversation metadata, block list, and up to 250 recent messages per confirmed unencrypted room by default |
| `delima-message-search` (IndexedDB v2) | Plaintext message and attachment metadata, including decrypted text, plus indexing checkpoints for each room |
| SDK IndexedDB | Sync data and cryptographic material scoped to the account and device |
| Local storage | Theme, pane width, and notification preferences |
| Session storage | Pending OAuth and SSO sign-in state |

Search loads saved documents into memory in batches and indexes history from newest to oldest. Edits replace existing documents. Redactions and blocks remove searchable content. Directory and unencrypted-room searches can send typed queries to the homeserver. Decrypted documents stay local.

See [privacy and troubleshooting](KNOWN_LIMITATIONS.md), [keyboard shortcuts](DESIGN_SYSTEM.md), [feature status](PHASE_2_ROADMAP.md), and [third-party notices](THIRD_PARTY_LICENSES.md).
