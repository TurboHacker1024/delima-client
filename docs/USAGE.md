# Using Delima

## Sign in and open a chat

Enter your full Matrix ID, such as `@alice:example.org`, or enter the homeserver URL in **Server address**. Choose **Find sign-in options** to see the methods your server offers. Use **Continue in browser** for Matrix OAuth from an HTTPS Delima deployment. Legacy SSO and passwords depend on your homeserver’s advertised options.

Use **New conversation** to find people, create a private conversation, or join a Matrix room by alias or ID. Invitations appear in **Activity**. The search bar finds people, rooms, and indexed messages or files. Older results become available as Delima discovers retained history and decrypts messages for which it has keys.

## Send images, GIFs, and emoji

- Paste an image into the composer with **Ctrl+V** or **Command+V**. Review the attachment, add a caption if needed, then select **Send attachment**. Use the paperclip to attach an existing GIF or another supported file.
- Select **Copy image** on a loaded image attachment to put it on the clipboard. This button requires browser clipboard support and permission. The attachment’s download control is also available.
- Open **GIF** to see popular GIFs. Type in the search box to update results or clear it to return to popular GIFs. Choosing a GIF sends its GIPHY link as a Matrix message. Select **Load GIF preview** on a received link to load it in Delima. The deployment provides the shared key. See [Enable popular GIFs and search](DEPLOYMENT.md#enable-popular-gifs-and-search).
- Use the emoji button in the composer to find Unicode emoji, or use a message’s reaction button to react.

## Set your appearance and status

Open **Settings**, then **Appearance**, to choose Light, Dark, Ocean, Paper, or System. Open the account menu for **Online**, **Idle**, **Do not disturb**, or **Offline**. Online switches to Idle after five minutes without browser activity and returns to Online when activity resumes. Do not disturb suppresses Delima’s browser notifications. Matrix publishes Idle and Do not disturb as unavailable, with a status message for Do not disturb. Other clients may display these states differently.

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

In a two-member conversation, use the voice or video call button. Use **Share screen** in the active call to pick a screen or window. Delima requests 1080p at 60 fps for direct-call screen sharing. The browser reports the capture settings it could obtain. Group calls open the configured Element Call service. See [Calling from Delima](CALLING.md) for the network and deployment requirements.
