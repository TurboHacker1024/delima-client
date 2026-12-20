export type RoomJoinRule = "invite" | "public" | "knock";
export type RoomHistoryVisibility = "joined" | "invited" | "shared" | "world_readable";
export type RoomPermission = "invite" | "kick" | "ban" | "redact" | "events_default";
export type MemberModerationAction = "kick" | "ban" | "unban" | "mute" | "unmute";

export type RoomModerationAction =
  | { type: MemberModerationAction; userId: string; reason?: string }
  | { type: "power"; userId: string; level: number | undefined }
  | { type: "permission"; key: RoomPermission; level: number }
  | { type: "name" | "topic"; value: string }
  | { type: "join-rule"; value: RoomJoinRule }
  | { type: "history"; value: RoomHistoryVisibility };

export interface ModerationMember {
  userId: string;
  name: string;
  membership: "join" | "invite" | "ban" | "knock" | "leave";
  powerLevel?: number;
  actions: readonly MemberModerationAction[];
  canSetPower: boolean;
}

export interface RoomModerationView {
  members: readonly ModerationMember[];
  canBan: boolean;
  power?: {
    max: number;
    permissions: Record<RoomPermission, { level: number; canEdit: boolean }>;
  };
  name?: string;
  topic?: string;
  joinRule?: string;
  history?: string;
}
