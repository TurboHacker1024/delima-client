import type { MatrixClient } from "matrix-js-sdk";
import { CallErrorCode, CallEvent, CallState, CallType, type MatrixCall } from "matrix-js-sdk/lib/webrtc/call.js";
import { CallEventHandlerEvent } from "matrix-js-sdk/lib/webrtc/callEventHandler.js";
import { SDPStreamMetadataPurpose } from "matrix-js-sdk/lib/webrtc/callEventTypes.js";
import type { CallCommand, CallView } from "../domain/call";

interface ActiveCall {
  call: MatrixCall;
  name: string;
  detach(): void;
  failure?: string;
}

export class MatrixDirectCalls {
  private client?: MatrixClient;
  private active?: ActiveCall;
  private visible = false;

  constructor(
    private readonly changed: (call?: CallView) => void,
    private readonly allowed: (roomId: string) => boolean,
  ) {}

  attach(client: MatrixClient): void {
    this.detach();
    this.client = client;
    client.on(CallEventHandlerEvent.Incoming, this.incoming);
  }

  detach(): void {
    this.client?.off(CallEventHandlerEvent.Incoming, this.incoming);
    this.client = undefined;
    this.finish();
  }

  endIfRestricted(): void {
    if (this.active && !this.allowed(this.active.call.roomId)) this.finish();
  }

  async start(roomId: string, video: boolean): Promise<void> {
    if (!this.allowed(roomId)) throw new Error("Direct calling requires a joined two-person room.");
    if (this.active) throw new Error("End the current call before starting another.");
    const call = this.client?.createCall(roomId);
    if (!call) throw new Error("This browser does not support Matrix calls.");
    const active = this.watch(call);
    try {
      if (video) await call.placeVideoCall();
      else await call.placeVoiceCall();
    } catch {
      if (this.active === active) this.fail(active, "Couldn’t start the call. Check microphone and camera permissions.");
    }
  }

  async control(command: CallCommand): Promise<void> {
    const active = this.active;
    if (!active) {
      if (command === "hangup") this.clearView();
      return;
    }
    if (command === "hangup" || command === "decline") {
      this.finish();
      return;
    }
    const { call } = active;
    if (!this.allowed(call.roomId)) {
      this.finish();
      return;
    }
    if (command === "answer") await call.answer();
    else if (command === "microphone") await call.setMicrophoneMuted(!call.isMicrophoneMuted());
    else if (command === "camera") await call.setLocalVideoMuted(!call.isLocalVideoMuted());
    else if (command === "screen") {
      const sharing = !call.isScreensharing();
      const result = await call.setScreensharingEnabled(sharing, { audio: false, throwOnFail: true });
      if (result) await preferHighFrameRate(call);
    }
    if (this.active === active) this.emit(active);
  }

  private readonly incoming = (call: MatrixCall): void => {
    if (this.active || !this.allowed(call.roomId)) { call.reject(); return; }
    this.watch(call);
  };

  private watch(call: MatrixCall): ActiveCall {
    const publish = () => {
      if (this.active === active) {
        if (call.state === CallState.Ended) this.finish(false);
        else this.emit(active);
      }
    };
    const failed = (error: { code?: string }) => {
      if (this.active === active) this.fail(active, error.code === CallErrorCode.IceFailed
        ? "Couldn’t connect the media. Check the homeserver’s TURN configuration."
        : "The call failed. Check your connection and media permissions.");
    };
    const replaced = (replacement: MatrixCall) => {
      if (this.active !== active) return;
      active.detach();
      this.watch(replacement);
    };
    const active: ActiveCall = {
      call,
      name: this.client?.getRoom(call.roomId)?.name || "Direct call",
      detach: () => {
        call.off(CallEvent.State, publish);
        call.off(CallEvent.FeedsChanged, publish);
        call.off(CallEvent.Hangup, publish);
        call.off(CallEvent.Error, failed);
        call.off(CallEvent.Replaced, replaced);
      },
    };
    this.active = active;
    call.on(CallEvent.State, publish);
    call.on(CallEvent.FeedsChanged, publish);
    call.on(CallEvent.Hangup, publish);
    call.on(CallEvent.Error, failed);
    call.on(CallEvent.Replaced, replaced);
    this.emit(active);
    return active;
  }

  private fail(active: ActiveCall, message: string): void {
    active.failure = message;
    this.emit(active);
    this.finish(true, false);
  }

  private finish(notifyRemote = true, clear = true): void {
    const active = this.active;
    this.active = undefined;
    if (active) {
      const { call } = active;
      if (notifyRemote && call.state !== CallState.Ended) {
        if (call.state === CallState.Ringing) call.reject();
        else call.hangup(CallErrorCode.UserHangup, true);
      }
      active.detach();
    }
    if (clear) this.clearView();
  }

  private clearView(): void {
    if (this.visible) this.changed();
    this.visible = false;
  }

  private emit({ call, name, failure }: ActiveCall): void {
    const local = call.getLocalFeeds();
    const screen = local.find((feed) => feed.purpose === SDPStreamMetadataPurpose.Screenshare);
    const capture = screen?.stream.getVideoTracks()[0]?.getSettings();
    this.visible = true;
    this.changed({
      roomId: call.roomId,
      name,
      phase: failure ? "failed" : call.state === CallState.Ringing ? "ringing"
        : call.state === CallState.Connected ? "connected" : "connecting",
      video: call.type === CallType.Video,
      muted: call.isMicrophoneMuted(),
      cameraOff: call.isLocalVideoMuted(),
      sharing: call.isScreensharing(),
      capture,
      error: failure,
      feeds: failure ? [] : [...call.getRemoteFeeds(), ...local].map((feed) => ({
        stream: feed.stream,
        local: feed.isLocal(),
        screen: feed.purpose === SDPStreamMetadataPurpose.Screenshare,
        label: feed.isLocal() ? "You" : name,
      })),
    });
  }
}

async function preferHighFrameRate(call: MatrixCall): Promise<void> {
  const feed = call.getLocalFeeds().find((item) => item.purpose === SDPStreamMetadataPurpose.Screenshare);
  const track = feed?.stream.getVideoTracks()[0];
  if (!track) return;
  track.contentHint = "motion";
  await track.applyConstraints({
    width: { ideal: 1920, max: 1920 },
    height: { ideal: 1080, max: 1080 },
    frameRate: { ideal: 60, max: 60 },
  }).catch(() => undefined);
  const sender = call.peerConn?.getSenders().find((item) => item.track === track);
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings.length) return;
  for (const encoding of params.encodings) {
    encoding.maxFramerate = 60;
    encoding.maxBitrate = 8_000_000;
  }
  await sender.setParameters(params).catch(() => undefined);
}
