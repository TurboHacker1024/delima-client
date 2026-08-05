# Delima

Delima is a fast, browser-based Matrix client for workplace conversations. It connects directly to your Matrix homeserver and provides messaging, encrypted history, local search, notifications, and a familiar team-chat workflow.

## Features

- Password and Matrix SSO sign-in with homeserver discovery and saved-session restoration.
- Joined rooms, direct messages, invitations, archived conversations, drafts, unread counts, and activity updates.
- Plain-text and supported formatted messages, replies, edits, reactions, redactions, attachments, and history navigation.
- Encrypted-room decryption, device verification, secret storage, key backup, and on-demand recovery through `matrix-js-sdk`.
- Unified local search for people, conversations, messages, links, and attachment metadata. Decrypted message text is indexed only on the current device.
- Live presence, typing indicators, read receipts, browser notifications, quiet hours, and per-conversation notification settings.
- Account-wide blocking with filtering across timelines, search, activity, notifications, and cached data.
- Keyboard navigation, visible focus states, reduced-motion support, forced-colors support, and responsive layouts.

## Requirements

- Node.js `>=22.13.0`
- npm
- A modern browser with IndexedDB and WebAssembly support
- A Matrix homeserver reachable from the browser over HTTPS (HTTP is allowed for local development)

## Development

```bash
git clone <repository-url>
cd delima-client
npm ci
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For browser tests, install the pinned Chromium build once:

```bash
npx playwright install chromium
```

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_DELIMA_DEFAULT_SERVER` | No | Prefills sign-in with a Matrix server origin, such as `https://matrix.example.com`. |
| `NEXT_PUBLIC_DELIMA_ENABLE_DEMO` | No | Enables controlled demo fixtures for local QA. It is disabled in production. |

These variables are compiled into browser code and must not contain secrets. Never put passwords, access tokens, recovery keys, or private credentials in `NEXT_PUBLIC_*` variables.

To run the controlled demo locally:

```bash
NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true npm run dev
```

Use `https://matrix.example.com` and disposable test credentials. Demo mode is for UI testing; it does not test homeserver, SSO, media, or cryptographic interoperability.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server on port 3000. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build. |
| `npm test` | Run the Vitest suite once. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Run the Playwright Chromium suite against the controlled demo server. |
| `npm run typecheck` | Run strict TypeScript checking. |
| `npm run lint` | Run ESLint. |
| `npm run check` | Run typecheck, lint, tests, and the production build. |
| `npm audit` | Audit project dependencies. |

The current test baseline is 421 unit/integration tests across 41 files and 11 Playwright scenarios. The automated suites use controlled fixtures and do not require a public Matrix server.

## Connecting to Matrix

1. Enter a complete Matrix address, such as `@alex:example.com`, and choose **Find sign-in options**.
2. Review the discovered homeserver, or enter its full Client-Server API origin manually.
3. Choose an advertised SSO provider or sign in with a password when supported.

Delima accepts HTTPS for remote servers and HTTP only for loopback development addresses. It rejects embedded credentials, non-web schemes, and unsafe server values. Browser CORS and the homeserver's advertised login, sync, media, and SSO endpoints must allow the Delima origin.

## Encryption and local data

Delima delegates encryption, cross-signing, secret storage, and key backup to the official Matrix SDK. Missing keys remain visible as non-plaintext placeholders until recovery succeeds. Older history is recovered as it is browsed rather than importing an entire backup before the interface becomes usable.

To make search fast, Delima maintains a separate device-local IndexedDB index of successfully decrypted message text, sender and room names, links, and attachment metadata. This plaintext index is never sent to Synapse. It is scoped to the account, browser profile, origin, and device; clearing site data or using another device requires the index to be rebuilt.

Access-token sessions, drafts, preferences, recent unencrypted cache data, the local search index, and Matrix SDK sync/crypto stores are stored in browser storage and are not encrypted by Delima itself. Use HTTPS, a trusted device, operating-system disk encryption, and sign out on shared computers.

## Notifications and blocking

Notifications are opt-in and support All messages, Mentions only, Off, quiet hours, and per-conversation overrides. Active conversations, own messages, muted rooms, and historical sync events are suppressed. Delivery after the browser closes requires a deployed Matrix push gateway and web-push configuration.

Blocking uses Matrix's `m.ignored_user_list` and also filters the local UI. Blocked users are removed from timelines, search, activity, notifications, cached projections, and direct-message interactions. In shared rooms, Matrix membership and server-side access are unchanged; use room moderation controls when someone must be removed from a room.

## Current limitations

Delima does not yet include registration or password reset, multiple active accounts, an application lock, Spaces, threads, pins/shared-files views, calls, screen sharing, QR verification, a full device/session manager, background sync after the browser closes, malware scanning, resumable uploads, or a public-room browser.

Homeserver configuration and SDK support affect SSO, directories, invitations, media, push notifications, retention, and encrypted-history recovery. See [Known limitations](docs/KNOWN_LIMITATIONS.md) for details and the [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md) for planned work.

## Architecture

- `src/matrix/` is the Matrix SDK adapter and event bridge.
- `src/domain/` contains framework-independent models and reliability rules.
- `src/search/` owns the local search index and progressive history indexing.
- `src/storage/` owns versioned Delima IndexedDB storage and cleanup.
- `src/application/` coordinates login, sync, cache hydration, messaging, notifications, and preferences.
- `src/services/` contains encryption, attachment, notification, and diagnostics services.
- `src/ui/` contains the React interface and design system.
- `worker/` contains the Vinext/Cloudflare Worker entry point and security headers.

See [Architecture](docs/ARCHITECTURE.md) and [Design system](docs/DESIGN_SYSTEM.md) for more detail.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md)
- [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md)
- [Third-party licenses](docs/THIRD_PARTY_LICENSES.md)

## License

The repository currently declares `"private": true` and does not include a project license. Dependency licenses and notices are listed in [Third-party licenses](docs/THIRD_PARTY_LICENSES.md).
