# Using Delima

## Sign in and open a chat

Enter your full Matrix ID, such as `@alice:example.org`, or enter the homeserver URL in **Server address**. Choose **Find sign-in options** to see the methods your server offers. Use **Continue in browser** for Matrix OAuth from an HTTPS Delima deployment. Legacy SSO and passwords depend on your homeserver’s advertised options.

Use **New conversation** to find people, create a private conversation, or join a Matrix room by alias or ID. Invitations appear in **Activity**. The search bar finds people, rooms, and indexed messages or files. Older results become available as Delima discovers retained history and decrypts messages for which it has keys.

Open **Spaces and room directory** above the chat list to browse joined Spaces, add rooms to a Space you administer, and search the public room directory. Use **Room tools → Room settings** to favorite a room or mark it low priority. Those groups are available from the room browser.

## Send images, GIFs, and emoji

- Paste an image into the composer with **Ctrl+V** or **Command+V**. Review the attachment, add a caption if needed, then select **Send attachment**. Use the paperclip to attach an existing GIF or another supported file.
- Select **Copy image** on a loaded image attachment to put it on the clipboard. This button requires browser clipboard support and permission. The attachment’s download control is also available.
- Open **GIF** to see popular GIFs. Type in the search box to update results or clear it to return to popular GIFs. Choosing a GIF sends its GIPHY link as a Matrix message. Select **Load GIF preview** on a received link to load it in Delima. To enable search and previews, enter your GIPHY key in **Settings → API keys**. It clears when you sign out, reload, or close the app.
- Use the emoji button in the composer to find Unicode emoji, or use a message’s reaction button to react.
- Use **Format message** for bold, italic, strikeout, code, and quotes. Use **Record voice message**, then **Stop recording**, to attach a recording for review before sending. Recording requires microphone access and browser support.

## Threads, polls, and shared content

Open a message’s **Message tools** for threads, forwarding, pinning, link previews, or reporting. A thread has its own reply composer. **Room tools → Threads** lists threads in the room. Forwarding sends the selected text or reuploads the attached file to the destination room using its Matrix media and encryption settings. Link previews are requested from the homeserver when you select **Load link preview**.

**Room tools** also provides pinned messages, shared files, polls, widgets, and chat export. Shared files can scan earlier history. Polls use Matrix poll events, and the server and other clients determine which historical polls and votes they can display. Chat export downloads up to 2,000 recent events as text, HTML, or JSON. The export can contain plaintext from encrypted rooms.

Room admins can add HTTPS URL widgets and manage publishing, aliases, avatars, and advanced power levels where the homeserver permits it. Widgets run in sandboxed frames and depend on the destination allowing embedding.

## Set your appearance and status

Open **Settings**, then **Appearance**, to choose Light, Dark, Ocean, Paper, or System. Open the account menu for **Online**, **Idle**, **Do not disturb**, or **Offline**. Online switches to Idle after five minutes without browser activity and returns to Online when activity resumes. Do not disturb suppresses Delima’s browser notifications. Matrix publishes Idle and Do not disturb as unavailable, with a status message for Do not disturb. Other clients may display these states differently.

In **Settings → Matrix account**, load and edit your profile, rename or sign out other sessions, and configure keyword alerts and account notification rules. Server-specific reauthentication may require the homeserver’s account site. **Verify this device** opens QR and code comparison. To verify someone else, open **Message tools → Verify sender** on a message in your direct chat.

## Moderate a room

Right-click a message or a member in **Conversation details** to see available actions for that account. On a focused message or participant, **Shift+F10** opens the same menu. In rooms with large rosters, open **Conversation details → Room moderation** and select **Load members and permissions**. Filter by name or Matrix ID to find members and banned accounts.

| Action | Effect and required permission |
| --- | --- |
| Kick | Removes a joined, invited, or knocking member. Your level must meet the room’s kick threshold and exceed the target’s level. |
| Ban | Prevents the account from joining. Your level must meet the ban threshold and exceed the target’s level. |
| Unban | Lifts the ban so the account can rejoin under the room’s join rules. Your level must meet both the kick and ban thresholds and exceed the target’s level. |
| Mute | Lowers a joined member’s level below the thresholds for ordinary messages, encrypted messages, and stickers. This blocks posting while the member can still read the room. |
| Unmute | Removes the individual posting restriction by returning the member to the room’s default power level when that level allows posting. To assign a custom role afterward, use **Change power**. |

Mute and unmute require permission to update the room’s power-level event and a higher level than the target. Delima shows power values to room admins and moderators, including accounts delegated moderation powers at custom levels. Thresholds are editable only when Matrix permits the change. The homeserver authorizes every submitted action. [Matrix power levels](https://spec.matrix.org/v1.20/client-server-api/#mroompower_levels) · [Room authorization rules](https://spec.matrix.org/v1.20/rooms/v12/#authorisation-rules)

Use the same panel for room name, topic, join rules, and history visibility where you have permission. To redact another person’s message, use the message’s own **Delete** action when available. Kicking or banning someone is a room action. Account-level blocking is available under **Settings**.

## Call and share your screen

In a two-member conversation, use the voice or video call button. Use **Share screen** in the active call to pick a screen or window. Delima requests 1080p at 60 fps for direct-call screen sharing. The browser reports the capture settings it could obtain. In a group room, **Open Matrix group call** opens an in-app MatrixRTC call. See [Calling from Delima](CALLING.md) for the network and deployment requirements.
