# Delima

Delima is a fast, browser-based Matrix client for workplace conversations. It connects directly to a Matrix homeserver and provides messaging, encrypted history, local search, notifications, and a familiar team-chat experience.

## Highlights

- Matrix OAuth 2.0 browser sign-in with session refresh and revocation, plus homeserver discovery, password sign-in, and Matrix SSO.
- Direct messages, rooms, invitations, drafts, unread counts, and archived conversations.
- Replies, edits, redactions, searchable Unicode emoji for messages and reactions, and multi-year history navigation.
- Clipboard image paste and copy, GIF uploads and GIPHY search, received stickers, and playback of supported audio and video files.
- Room joining by alias or ID, room leaving, and five appearance options.
- Online, Idle, Do not disturb, and Offline status, with automatic idle detection.
- Right-click kick, ban, and posting mute, with staff-only power levels and room access settings.
- Direct calls and in-app MatrixRTC group calls, with voice, video, and screen sharing.
- Spaces, favorites, low-priority rooms, and a public room browser.
- Threads, voice messages, rich-text composition, forwarding, polls, pinned messages, shared-file browsing, and chat export.
- Matrix profile editing, device management, QR verification, and account-level keyword notifications.
- Encrypted-room decryption, device verification, key backup, and history recovery through `matrix-js-sdk`.
- Unified local search for people, conversations, messages, links, and attachment metadata.
- Presence, typing indicators, read receipts, browser notifications, and blocking.
- Responsive layouts, keyboard navigation, and accessible controls.

## Run locally

For the Rust/Tauri Windows app and NSIS installer, see [Delima for Windows](docs/WINDOWS_DESKTOP.md).

Use Node.js `>=22.13.0`, npm, and a modern browser.

```bash
git clone https://github.com/jbrgilbrech/delima-client.git
cd delima-client
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For optional local configuration, copy `.env.example` to `.env.local` and set the values described below.

For Matrix.org, find the sign-in options using your full Matrix ID or `https://matrix-client.matrix.org`. On an HTTPS deployment, choose **Continue in browser** to sign in through the Matrix account service. For an HTTP localhost deployment, use **Continue with Single sign-on** if the server requires an HTTPS OAuth callback.

See [Using Delima](docs/USAGE.md) for GIFs, clipboard images, status, moderation, and calling.

## Run with Docker

```bash
docker build -t delima-client .
docker run --rm -p 127.0.0.1:3000:3000 delima-client
```

Open [http://localhost:3000](http://localhost:3000). See the [deployment guide](docs/DEPLOYMENT.md) for a self-hosted homeserver, HTTPS, the shared GIPHY key, and container upgrades.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run build:container` | Build the standalone Next.js server used by the Docker image. |
| `npm run start` | Serve the production build. |
| `npm test` | Run unit and integration tests. |
| `npm run test:e2e` | Run Playwright browser tests. |
| `npm run check` | Run typecheck, lint, tests, and the build. |

Install the browser test dependency once with `npx playwright install chromium`. The tests use controlled fixtures and require no public Matrix account.

## Configuration

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_DELIMA_DEFAULT_SERVER` | Optional Matrix server origin shown in the sign-in form. |
| `NEXT_PUBLIC_DELIMA_ENABLE_DEMO` | Enables controlled demo fixtures for local QA. Keep it disabled in production. |
| `DELIMA_GIPHY_API_KEY` | Optional GIPHY web key shared by all visitors to this deployment. Set it at runtime, such as with Docker’s `--env-file`. |
| `NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL` | Optional HTTPS origin for a standalone Element Call deployment. |

The `NEXT_PUBLIC_*` values are compiled into browser code. Delima delivers the runtime GIPHY web key to browsers for direct GIPHY requests. The picker loads popular GIFs on opening and searches as you type. [GIPHY API documentation](https://developers.giphy.com/docs/api/)

See [Calling from Delima](docs/CALLING.md) for TURN and MatrixRTC setup.

To run the demo fixtures locally:

```bash
NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true npm run dev
```

Use disposable test credentials with the demo server address shown in `.env.example`. Demo mode tests the interface, not Matrix server or encryption interoperability.

## Contributing

Run `npm ci`, `npm run check`, and `npm run test:e2e` before submitting changes. Update the matching page in `docs/` when a change affects setup, user workflows, or a known limitation.

Commit source, dependency lockfiles, and configuration templates with placeholder values. Keep runtime env files, local credentials, browser test sessions, generated reports, framework caches, databases, and exported Docker images in ignored local paths. The Docker context filters those artifacts separately.

## Data and encryption

Delima delegates encryption, cross-signing, secret storage, and key backup to the official Matrix SDK. Decrypted message text used for fast search is indexed locally in the browser and is never sent to Synapse.

Sessions, drafts, preferences, recent cache data, the local search index, and Matrix SDK stores are kept in browser storage. They are not encrypted by Delima itself, so use HTTPS and a trusted device.

## Limitations

Delima is a browser client. The Matrix account service handles OAuth registration and password recovery. Custom emoji packs, sticker sending, multiple active accounts, closed-browser push delivery, and resumable uploads remain unavailable. Homeserver configuration affects sign-in, media, group calls, notifications, retention, and encrypted-history recovery.

See [Known limitations](docs/KNOWN_LIMITATIONS.md), the [Architecture](docs/ARCHITECTURE.md), and the [Phase 2 roadmap](docs/PHASE_2_ROADMAP.md) for more detail.
