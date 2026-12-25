# Delima for Windows

Delima includes a Rust application host and a per-user Windows installer. Tauri bundles Delima’s existing React interface in Microsoft Edge WebView2. The installed app connects directly to the Matrix homeserver and starts without a Node.js server, browser tab, or Docker container.

## Install

Download the x64 installer from the [latest release](https://github.com/TurboHacker1024/delima-client/releases/latest), run it, and open **Delima** from the Start menu. The installer can provision the Microsoft Edge WebView2 Runtime if Windows does not already have it. Local builds are unsigned. [Tauri Windows installer documentation](https://v2.tauri.app/distribute/windows-installer/)

The desktop app has its own WebView2 profile. Sign in once to create a desktop session and then use Matrix device verification or encrypted backup recovery to retrieve older encrypted messages.

## Sign in

Enter your Matrix ID or homeserver URL and select **Find sign-in options**. Password sign-in runs in Delima. OAuth and legacy single sign-on open the default browser and return through a temporary IPv4 loopback callback. The host checks the expected callback state, and the Matrix OAuth flow uses the existing PKCE client for code exchange, session refresh, and revocation. [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)

A homeserver and its identity provider must allow browser requests from the desktop WebView origin `https://tauri.localhost`. OAuth also requires the server to accept native client registration and a loopback redirect. If a server blocks either, check its CORS and authentication configuration. Development uses `http://127.0.0.1:1420` as the WebView origin.

Calling and screen sharing are experimental. Enable calls in **Settings → Experimental features** and see [calling setup](CALLING.md); support depends on the device and homeserver.

## Build on Windows

Install Node.js 24, Rust 1.92 or later with the x64 MSVC toolchain, Visual Studio Build Tools with **Desktop development with C++**, and the Microsoft Edge WebView2 Runtime. [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows)

```powershell
npm ci
npm run desktop:build
```

The build produces these files.

| Artifact | Default path |
| --- | --- |
| Per-user NSIS installer | `src-tauri/target/release/bundle/nsis/Delima_<version>_x64-setup.exe` |
| Standalone application executable | `src-tauri/target/release/delima-desktop.exe` |

Use `npm run desktop:dev` for the Tauri window with live frontend changes. The separate frontend build is `npm run desktop:web:build`. Run Rust tests with `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

### Optional configuration

Set `NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL` to include the optional external call fallback.

To enable GIF search, turn it on in **Settings → Experimental features** and add your own key in **Settings → API keys**. Delima keeps it in memory until you sign out or close the app. Older installations may still have a local GIPHY environment file. Remove it once the old key has been rotated and the new app is installed.

## GitHub releases and automatic updates

The [Windows release workflow](../.github/workflows/windows-release.yml) builds the release tag and attaches `Delima_<version>_x64-setup.exe` when a GitHub Release is published. Use a version tag such as `v0.2.0`. A manual run with an existing release tag builds that tag and attaches its installer. Leave the tag blank to produce a workflow artifact for testing. The desktop update feed uses releases from TurboHacker1024/delima-client.

In the desktop app, open **Settings → Updates** to check GitHub for a newer release:

- **With signing configured:** Delima downloads the signed installer, verifies its signature, installs it, and restarts automatically. Generate a Tauri signing keypair with `npx tauri signer generate`. Add the private key as the repository secret `TAURI_SIGNING_PRIVATE_KEY`, its password as `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and the public key as the repository variable `DELIMA_UPDATER_PUBKEY`. Keep the same signing key for future releases and back up the private key securely. The first installed version must be built with this public key for automatic updates to work.
- **Without signing secrets:** The workflow still builds and attaches the Windows installer to each release, and **Settings → Updates** opens the GitHub release installer in your browser when a newer version is published.
