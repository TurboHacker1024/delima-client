# Delima

Delima is a fast, browser-based Matrix client for workplace conversations. It connects directly to a Matrix homeserver and provides messaging, encrypted history, local search, notifications, and a familiar team-chat experience.

## Highlights

- Password and Matrix SSO sign-in with homeserver discovery.
- Direct messages, rooms, invitations, drafts, unread counts, and archived conversations.
- Replies, edits, reactions, redactions, attachments, and multi-year history navigation.
- Encrypted-room decryption, device verification, key backup, and history recovery through `matrix-js-sdk`.
- Unified local search for people, conversations, messages, links, and attachment metadata.
- Presence, typing indicators, read receipts, browser notifications, and blocking.
- Responsive layouts, keyboard navigation, and accessible controls.

## Run locally

Requirements: Node.js `>=22.13.0`, npm, and a modern browser.

```bash
git clone <repository-url>
cd delima-client
npm ci
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For browser tests, install Chromium once:

```bash
npx playwright install chromium
```

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build. |
| `npm test` | Run unit and integration tests. |
| `npm run test:e2e` | Run Playwright browser tests. |
| `npm run check` | Run typecheck, lint, tests, and the build. |

The current baseline is 421 unit/integration tests and 11 Playwright scenarios. Tests use controlled fixtures and do not require a public Matrix server.

## Configuration

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_DELIMA_DEFAULT_SERVER` | Optional Matrix server origin shown in the sign-in form. |
| `NEXT_PUBLIC_DELIMA_ENABLE_DEMO` | Enables controlled demo fixtures for local QA. Keep it disabled in production. |

These values are compiled into browser code. Never put passwords, access tokens, recovery keys, or other secrets in `NEXT_PUBLIC_*` variables.

To run the demo fixtures locally:

```bash
NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true npm run dev
```

Use disposable test credentials with the demo server address shown in `.env.example`. Demo mode tests the interface, not Matrix server or encryption interoperability.

## Data and encryption

Delima delegates encryption, cross-signing, secret storage, and key backup to the official Matrix SDK. Decrypted message text used for fast search is indexed locally in the browser and is never sent to Synapse.

Sessions, drafts, preferences, recent cache data, the local search index, and Matrix SDK stores are kept in browser storage. They are not encrypted by Delima itself, so use HTTPS and a trusted device.

## Limitations

Delima is early-stage software. It does not yet include registration, multiple active accounts, Spaces, threads, calls, screen sharing, a full device/session manager, background sync after the browser closes, malware scanning, or resumable uploads. Homeserver configuration affects SSO, media, notifications, retention, and encrypted-history recovery.

See [Known limitations](docs/KNOWN_LIMITATIONS.md), the [Architecture](docs/ARCHITECTURE.md), and the [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md) for more detail.
