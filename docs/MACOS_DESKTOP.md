# Delima on macOS

macOS support is in development for Apple silicon. There is no Mac release or automatic release workflow yet. Tauri uses the system WebKit webview, with its own app profile. Homeservers must allow requests from `tauri://localhost` for the desktop app.

To run locally on an Apple silicon Mac, install Node.js 22.13 or newer, Rust 1.92 or newer, and the [Tauri macOS prerequisites](https://v2.tauri.app/start/prerequisites/#macos). From the repository root:

```sh
npm ci
npm run desktop:dev
```

Closing the window hides it; select Delima in the Dock to reopen it, or use Quit Delima to exit. The Dock badge shows the unread count. The app asks macOS for microphone and camera access when required. Screen sharing and call permissions need testing on a real Mac.

Updates are manual: if a future release contains an Apple silicon DMG, Settings opens its download; otherwise it opens the release page. Signing, notarization, release packaging and automatic updates have not been set up. Test sign-in, notifications, calls, media capture and encrypted messaging before distributing a Mac build.
