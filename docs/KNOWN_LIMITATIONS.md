# Using Delima

## Sign-in and recovery

- **Can’t sign in?** Enter your full Matrix ID and select **Find sign-in options**. If discovery fails, enter the HTTPS address of your homeserver’s client API. Your server must allow requests from Delima’s web address.
- **Browser sign-in fails on localhost?** Some servers require an HTTPS callback. Use an HTTPS deployment or choose single sign-on if offered. Manage your account through your homeserver.
- **Setting up recovery?** Go to **Settings → Security → Set up secure recovery**. Save your decryption password or recovery key somewhere private before signing out or clearing browser data.
- **Missing older messages?** Open an encrypted chat or choose **Decrypt chats** in **Settings → Security**. A key-only backup requires the saved key. Delima retries the open chat first. History depends on what the server retained and which message keys your devices or backup still have.
- **Need to verify a device?** Start verification in **Settings → Security**. Compare the emoji or numbers on both devices and confirm only if they match.

## Chat and search

- **Can’t send?** Check your connection and whether another tab controls the session. Archived rooms and blocked direct chats are read-only. For an invitation, open **Activity** and accept it first.
- **Missing a search result?** Older history is indexed in the background on this browser. Give it time after signing in or recovering keys. Try **Go to date** to browse a chat directly. File search covers names, captions, links, and metadata, not the contents of documents.
- **Can’t send a file?** Select one file at a time, up to 50 MiB. Your server may allow less. Downloads are limited to 100 MiB. Keep the tab open until the upload finishes. Audio and video playback depend on browser support.
- **Missing alerts?** Allow notifications in the browser and operating system. Check **Settings → Notifications**, quiet hours, and the conversation’s notification setting. Keep Delima open for alerts.
- **Looking for a feature?** Delima supports one active account. Calls, screen sharing, and scheduled messages are unavailable.

## Privacy on this device

- Check **Conversation details** before sharing sensitive information. Only rooms marked **End-to-end encrypted** encrypt messages and attachments for room members.
- Delima stores session credentials, drafts, recent unencrypted chats, and a plaintext search index in your browser profile. The index includes decrypted messages. Delima searches encrypted history locally, but directory and unencrypted-room searches can send the words you type to the homeserver.
- To block someone, go to **Settings → Security → Blocked people**. Blocking hides their messages, but they can still see what you post in shared rooms. Delima also shows you as offline to everyone while your block list is nonempty.
- On a shared device, save your recovery information, sign out, then clear Delima’s site data. Browser notifications can show message previews on the lock screen.

Optional GIPHY search contacts GIPHY only after enabling it in the GIF picker. Searches and your network address are visible to GIPHY. Exported conversations can contain decrypted plaintext; protect exported files.
