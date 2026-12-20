# Delima for Windows

The `windows-desktop` branch adds a Rust application host and a per-user Windows installer. Tauri bundles Delima’s existing React interface in Microsoft Edge WebView2. The installed app connects directly to the Matrix homeserver and starts without a Node.js server, browser tab, or Docker container.

## Install

Run `Delima_0.1.0_x64-setup.exe` and open **Delima** from the Start menu. The installer can provision the Microsoft Edge WebView2 Runtime if Windows does not already have it. Local builds are unsigned. [Tauri Windows installer documentation](https://v2.tauri.app/distribute/windows-installer/)

The desktop app has its own WebView2 profile. Sign in once to create a desktop session and then use Matrix device verification or encrypted backup recovery to retrieve older encrypted messages.

## Sign in

Enter your Matrix ID or homeserver URL and select **Find sign-in options**. Password sign-in runs in Delima. OAuth and legacy single sign-on open the default browser and return through a temporary IPv4 loopback callback. The host checks the expected callback state, and the Matrix OAuth flow uses the existing PKCE client for code exchange, session refresh, and revocation. [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)

A homeserver and its identity provider must allow browser requests from the desktop WebView origin `https://tauri.localhost`. OAuth also requires the server to accept native client registration and a loopback redirect. If a server blocks either, check its CORS and authentication configuration. Development uses `http://127.0.0.1:1420` as the WebView origin.

In-app calls and screen sharing still depend on the browser runtime, Windows media permissions, and the homeserver’s TURN or MatrixRTC configuration. See [Calling from Delima](CALLING.md).

## Build on Windows

Install Node.js 24, Rust 1.92 or later with the x64 MSVC toolchain, Visual Studio Build Tools with **Desktop development with C++**, and the Microsoft Edge WebView2 Runtime. [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows)

```powershell
npm ci
npm run desktop:build
```

The build produces these files.

| Artifact | Default path |
| --- | --- |
| Per-user NSIS installer | `src-tauri/target/release/bundle/nsis/Delima_0.1.0_x64-setup.exe` |
| Standalone application executable | `src-tauri/target/release/delima-desktop.exe` |

Use `npm run desktop:dev` for the Tauri window with live frontend changes. The separate frontend build is `npm run desktop:web:build`. Run Rust tests with `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

### Optional configuration

Set `NEXT_PUBLIC_DELIMA_DEFAULT_SERVER` before building to prefill a homeserver. Set `NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL` to include the optional external call fallback.

For GIPHY, set the `DELIMA_GIPHY_API_KEY` environment variable before launching or set the same variable in `%LOCALAPPDATA%\Delima\giphy.env`. Restart Delima after changing it. Windows and the local Docker setup can use the same file. The key is delivered to the web UI for direct GIPHY requests. Keep the configuration file outside the repository and installer.
