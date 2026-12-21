export type CallCommand = "answer" | "decline" | "hangup" | "microphone" | "camera" | "screen";

export interface CallFeedView {
  stream: MediaStream;
  local: boolean;
  screen: boolean;
  label: string;
}

export interface CallView {
  roomId: string;
  name: string;
  phase: "ringing" | "connecting" | "connected" | "failed";
  video: boolean;
  muted: boolean;
  cameraOff: boolean;
  sharing: boolean;
  feeds: readonly CallFeedView[];
  capture?: { width?: number; height?: number; frameRate?: number };
  error?: string;
}

export function elementCallRoomUrl(base: string | undefined, roomId: string, accountAddress: string): string | undefined {
  if (!base || !roomId.startsWith("!")) return undefined;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    url.pathname = "/room/";
    url.search = "";
    const params = new URLSearchParams({ roomId, perParticipantE2EE: "true" });
    const separator = accountAddress.indexOf(":");
    if (separator >= 0) params.set("viaServers", accountAddress.slice(separator + 1));
    url.hash = "?" + params.toString();
    return url.href;
  } catch {
    return undefined;
  }
}
