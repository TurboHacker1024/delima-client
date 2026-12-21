# Delima

Delima is a browser-based Matrix client for direct messages and group chats. It supports end-to-end encryption, file sharing, Spaces, threads, polls, and search across chat history. A Windows desktop build is also available.

## Sign in

1. Open an existing Delima site or [run it locally](#run-locally).
2. Enter your full Matrix ID, such as `@alex:example.org`, or your homeserver address.
3. Select **Find sign-in options** and choose browser sign-in, single sign-on, or password if offered.
4. If **Decrypt your chats** appears, enter your **decryption password**. It may differ from your sign-in password. If you set up recovery with a key, use that key instead.

Dismissed the prompt? Open an encrypted chat again or go to **Settings → Security**. Older messages decrypt as you browse, provided their keys are available.

## Everyday tasks

| To | Do this |
| --- | --- |
| Start or join a chat | Select **New conversation**. Choose people or enter a room alias or ID under **Join a room**. |
| Tag someone | Type `@` and part of their name. Select a suggestion with Enter or Tab. |
| Find a message or file | Press Ctrl+K or ⌘K. Try `budget has:attachment` or use the search filters. |
| Browse older messages | Select **Go to date** above the chat. |
| Change the theme | Open your profile menu in the top right and choose a theme. |
| Adjust alerts | Open **Settings → Notifications** to choose mentions only or set quiet hours. |

**Use a trusted device.** Delima stores session credentials, drafts, and searchable text from decrypted messages in your browser without additional encryption. Global search can send your query to your homeserver.

[Keyboard shortcuts](docs/DESIGN_SYSTEM.md#keyboard-shortcuts) · [Troubleshooting and privacy](docs/KNOWN_LIMITATIONS.md) · [Feature guide](docs/USAGE.md) · [Windows desktop](docs/WINDOWS_DESKTOP.md)

## Run locally

Clone the repository, then choose Docker or Node.js.

```sh
git clone https://github.com/TurboHacker1024/delima-client.git
cd delima-client
```

**Docker**

```sh
docker build -t delima-client .
docker run --rm -p 127.0.0.1:3000:3000 delima-client
```

**Node.js 22.13.0 or newer**

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open [localhost:3000](http://localhost:3000). Use HTTPS for shared deployments. See [setup and testing](docs/ARCHITECTURE.md#setup-and-testing) for configuration and demo sign-in.
