# Voice, video, and screen sharing in Delima

Calls are experimental and disabled by default. Enable **Settings → Experimental features → Enable voice and video calls** first. Availability and reliability depend on the device, browser, Matrix client, and homeserver.

## Two-person voice and video calls

Open a joined room with two members and select **Start voice call** or **Start video call**. The other participant needs a Matrix client that supports legacy Matrix one-to-one calling. Delima uses the official Matrix SDK for call signaling and WebRTC for media. The browser captures, encodes, decodes, and renders the streams on each participant’s device. Delima’s web server serves the app and leaves the media path to WebRTC.

Use HTTPS for a shared Delima deployment. The browser also allows media capture on localhost. Give the browser permission to use your microphone, camera, and chosen screen or window. During a direct call, screen sharing requests 1920×1080 at 60 fps. The call panel displays the capture settings the browser reports. The shared source, browser, encoder, CPU, and bandwidth can all reduce the received resolution or frame rate.

On different networks, direct calls commonly need TURN. Configure a dedicated TURN service such as coturn, then configure the homeserver to supply short-lived TURN credentials through the Matrix VoIP API. Keep the shared TURN secret on the server. Verify an answered call between two devices on different networks. [Synapse TURN setup](https://element-hq.github.io/synapse/latest/turn-howto.html)

## Group voice, video, and screen sharing

Group calls use MatrixRTC. For a Synapse deployment, follow the current Element Call self-hosting guide to configure the homeserver, a LiveKit SFU, and a MatrixRTC authorization service. Current Element Call releases discover the backend through the homeserver’s MatrixRTC transport endpoint. The authorization service supplies access to the SFU, which forwards media. Participants’ browsers still capture, encode, decode, and render the streams.

Use **Open Matrix group call** in a group room. Delima loads the Element Call component inside its call dialog with the active Matrix client and room. Users join with the same Matrix session. The homeserver must advertise a working MatrixRTC transport and authorize calls in the room.

To add an optional standalone fallback, serve the full Element Call web app over HTTPS and rebuild Delima with `NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL` pointing to it. For Docker, pass `--build-arg NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL=https://call.example.org`. The call dialog then offers **Open call in a new tab**. The 1080p60 capture request described above applies to Delima’s direct-call controls. [Element Call component integration](https://github.com/element-hq/element-call#element-call-as-a-component)

Verify with at least two signed-in devices on the target homeserver. Check joining, remote audio and video, screen sharing, and hang-up. Direct calling through TURN and group calling through MatrixRTC use separate server paths.

[Element Call self-hosting guide](https://github.com/element-hq/element-call/blob/main/docs/self_hosting.md) · [MatrixRTC authorization service deployment](https://github.com/element-hq/lk-jwt-service/blob/main/docs/deployment.md)
