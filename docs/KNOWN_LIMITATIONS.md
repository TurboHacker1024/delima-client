# Delima troubleshooting and privacy

## Sign-in and recovery

- **Can’t sign in?** Enter your full Matrix ID and select **Find sign-in options**. If discovery fails, enter the HTTPS address of your homeserver’s client API. Your server must allow requests from Delima’s web address.
- **Browser sign-in fails on localhost?** Some servers require an HTTPS callback. Use an HTTPS deployment or choose single sign-on if offered. Manage your account through your homeserver.
- **Setting up recovery?** Go to **Settings → Security → Set up a decryption password**. Save your decryption password or recovery key somewhere private before signing out or clearing browser data.
- **Missing older messages?** Open an encrypted chat or choose **Decrypt chats** in **Settings → Security**. A key-only backup requires the saved key. Delima retries the open chat first. History depends on what the server retained and which message keys your devices or backup still have.
- **Need to verify a device?** Start verification in **Settings → Security**. Compare the emoji or numbers on both devices and confirm only if they match.

## Chat and search

- **Can’t send?** Check your connection and whether another tab controls the session. Blocked direct chats are read-only. For an invitation, select **Review invitation** on the banner and accept it first.
- **Missing a search result?** Older history is indexed in the background on this browser. Give it time after signing in or recovering keys. Try **Go to date** to browse a chat directly. File search covers names, captions, links, and metadata, not the contents of documents.
- **Can’t send a file?** Select one file at a time, up to 50 MiB. Your server may allow less. Downloads are limited to 100 MiB. Keep the tab open until the upload finishes. Images load as they enter view. Audio and video playback depend on browser support.
- **Missing alerts?** Allow notifications in the browser and operating system. Check **Settings → Notifications**, quiet hours, and the conversation’s notification setting. Keep Delima open for alerts.
- **Looking for a feature?** Delima supports one active account. Scheduled messages are unavailable. Voice and video calls, screen sharing, and GIF search are experimental and must be enabled in **Settings → Experimental features**. See [calling setup](CALLING.md).

## Privacy on this device

- Check **Conversation details** before sharing sensitive information. Only rooms marked **End-to-end encrypted** encrypt messages and attachments for room members.
- Delima stores session credentials, drafts, recent unencrypted chats, and a plaintext search index in your browser profile. The index includes decrypted messages. Delima searches encrypted history locally, but directory and unencrypted-room searches can send the words you type to the homeserver.
- To block someone, go to **Settings → Privacy → Blocked people**. Blocking hides their messages, but they may still see your presence and profile, and messages you post in shared rooms. Delima uses private read receipts in shared rooms with blocked people, where supported.
- On a shared device, save your recovery information, sign out, then clear Delima’s site data. Browser notifications can show message previews on the lock screen.

Exported conversations can contain decrypted plaintext; protect exported files.
