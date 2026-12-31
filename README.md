# Delima Client — Open-Source Matrix Client for Teams

Delima is an open-source Matrix client for team messaging and collaboration, with a fast, streamlined interface. Use it in a browser or as a Windows, Linux, or Apple silicon macOS desktop app to connect to a compatible Matrix homeserver. Delima supports direct messages, group chats, encrypted rooms, file sharing, and searchable chat history.

[Download Delima](https://github.com/TurboHacker1024/delima-client/releases/latest) · [Getting started](#getting-started) · [Features](#features) · [Self-hosting](docs/DEPLOYMENT.md) · [Documentation](#documentation)

## A look at Delima

A team conversation, search, and appearance settings, shown with demo data.

![Delima team chat with a conversation, replies, and reactions](docs/screenshots/team-chat.png)

| Search across your workspace | Choose a theme that fits |
| --- | --- |
| ![Search results for messages and files in Delima](docs/screenshots/search.png) | ![Delima appearance settings with the dark theme selected](docs/screenshots/appearance.png) |

## Download Delima

- **Windows:** Download the x64 installer from the [latest release](https://github.com/TurboHacker1024/delima-client/releases/latest). See the [Windows installation guide](docs/WINDOWS_DESKTOP.md).
- **Linux:** Download the x86-64 `.deb` from the [latest release](https://github.com/TurboHacker1024/delima-client/releases/latest) for Ubuntu 24.04 or compatible newer Debian-based systems. See the [Linux installation guide](docs/LINUX_DESKTOP.md).
- **macOS:** Download the Apple silicon DMG from the [latest release](https://github.com/TurboHacker1024/delima-client/releases/latest). See the [macOS installation guide](docs/MACOS_DESKTOP.md) for first-launch instructions.
- **Web:** Use an existing Delima deployment or [run it locally](#run-locally). There is currently no hosted Delima site provided by this repository.

You need a Matrix account on a compatible homeserver. Availability of sign-in methods and features depends on the server, device, and browser.

## Features

- **Team messaging:** Direct messages, group rooms, threads, mentions, replies, reactions, edits, polls, and pinned messages.
- **Encrypted chat:** Matrix end-to-end encrypted rooms, device verification, and recovery of available message keys.
- **Search and sharing:** Search people, rooms, messages, and file metadata; share files, images, and voice messages.
- **A familiar workspace:** Customizable themes, keyboard shortcuts, notifications, room administration, and Spaces browsing.
- **Experimental extras:** Optional voice and video calls, screen sharing, and GIPHY search. Enable these in **Settings → Experimental features**. Calling also depends on client, browser, and homeserver support; see [calling setup](docs/CALLING.md).

Delima supports one active account. Search coverage depends on available history and encryption keys, and file search does not search document contents. See [feature status](docs/PHASE_2_ROADMAP.md) and [troubleshooting](docs/KNOWN_LIMITATIONS.md) for limitations.

## Getting started

1. Install a desktop app or open a Delima deployment.
2. Enter your full Matrix ID, such as `@alex:example.org`, or your homeserver address. Select **Find sign-in options** and choose an available method.
3. If prompted to decrypt your chats, enter your existing decryption password or recovery key. Your decryption password may differ from your sign-in password.
4. Select **New conversation** to start a chat or join a room. Press Ctrl+K or ⌘K to search.

For a new encrypted backup, open **Settings → Security → Set up a decryption password**. See the [user guide](docs/USAGE.md) for everyday tasks and the [keyboard shortcuts](docs/DESIGN_SYSTEM.md#keyboard-shortcuts).

**Use a trusted device:** Delima stores session credentials, drafts, and a plaintext search index that can include decrypted messages in the browser or desktop webview profile. Some searches send queries to your homeserver. See [privacy and troubleshooting](docs/KNOWN_LIMITATIONS.md#privacy-on-this-device).

## Run locally

Clone this repository:

```sh
git clone https://github.com/TurboHacker1024/delima-client.git
cd delima-client
```

With Node.js 22.13.0 or newer:

```sh
npm ci
npm run dev
```

Or use Docker:

```sh
docker build -t delima-client .
docker run --rm -p 127.0.0.1:3000:3000 delima-client
```

Open [http://localhost:3000](http://localhost:3000). For shared deployments, use HTTPS and configure your homeserver to allow browser requests from the Delima origin. See the [deployment guide](docs/DEPLOYMENT.md).

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` / `npm run start` | Build and serve the production app. |
| `npm run build:container` | Build the standalone Next.js server used by Docker. |
| `npm test` | Run unit and integration tests. |
| `npm run test:e2e` | Run Playwright browser tests. |
| `npm run check` | Run type checking, lint, tests, and the build. |
| `npm run desktop:dev` / `npm run desktop:build` | Develop or build the Tauri desktop app. |

Install Chromium for browser tests with `npx playwright install chromium`. See the [developer guide](docs/ARCHITECTURE.md) for demo fixtures, architecture, and testing.

`NEXT_PUBLIC_DELIMA_ENABLE_DEMO=true` enables local demo fixtures; leave it disabled in production. `NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL` optionally configures a standalone Element Call fallback. GIF search requires a personal GIPHY web API key in **Settings → API keys** and sends searches to GIPHY.

## Documentation

- [Using Delima](docs/USAGE.md) · [Keyboard shortcuts and interface](docs/DESIGN_SYSTEM.md) · [Privacy and troubleshooting](docs/KNOWN_LIMITATIONS.md)
- [Windows desktop](docs/WINDOWS_DESKTOP.md) · [Linux desktop](docs/LINUX_DESKTOP.md) · [Voice and video calling](docs/CALLING.md)
- [macOS desktop](docs/MACOS_DESKTOP.md) (Apple silicon)
- [Deployment](docs/DEPLOYMENT.md) · [Developer guide](docs/ARCHITECTURE.md) · [UI integration](src/ui/INTEGRATION.md) · [Feature status](docs/PHASE_2_ROADMAP.md)
- [License](LICENSE) · [Third-party licenses](docs/THIRD_PARTY_LICENSES.md)

Delima is licensed under the GNU General Public License v3.0. See the [license](LICENSE) and [third-party notices](docs/THIRD_PARTY_LICENSES.md) for details.
