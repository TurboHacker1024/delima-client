# Delima on macOS

Delima supports Apple silicon Macs. Download the `aarch64.dmg` file from the [latest release](https://github.com/TurboHacker1024/delima-client/releases/latest), open it, and drag Delima to Applications. Intel Macs are not supported.

The app is ad hoc signed and is not notarized by Apple. On first launch macOS may block it. If you trust the download, try opening it, then go to **System Settings → Privacy & Security** and select **Open Anyway** for Delima. This option appears after an attempt to open the app. See [Apple's instructions](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unidentified-developer-mh40616/mac).

Tauri uses the system WebKit webview, with its own app profile. Homeservers must allow requests from `tauri://localhost` for the desktop app.

To run locally on an Apple silicon Mac, install Node.js 22.13 or newer, Rust 1.92 or newer, and the [Tauri macOS prerequisites](https://v2.tauri.app/start/prerequisites/#macos). From the repository root:

```sh
npm ci
npm run desktop:dev
```

Closing the window hides it; select Delima in the Dock to reopen it, or use Quit Delima to exit. The Dock badge shows the unread count. The app asks macOS for microphone and camera access when required. Screen sharing and call permissions need testing on a real Mac.

Updates are manual: Settings opens the Apple silicon DMG download when one is available, or the release page otherwise. The [macOS release workflow](../.github/workflows/macos-release.yml) builds an ad hoc signed DMG when a release is published, or can be run manually for testing. Apple Developer ID signing, notarization and automatic updates are not configured.
