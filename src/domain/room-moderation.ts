export type RoomJoinRule = "invite" | "public" | "knock";
export type RoomHistoryVisibility = "joined" | "invited" | "shared" | "world_readable";
export type RoomPermission = "invite" | "kick" | "ban" | "redact" | "events_default";

export type RoomModerationAction =
  | { type: "kick" | "ban" | "unban"; userId: string; reason?: string }
  | { type: "power"; userId: string; level: number | undefined }
  | { type: "permission"; key: RoomPermission; level: number }
  | { type: "name" | "topic"; value: string }
  | { type: "join-rule"; value: RoomJoinRule }
  | { type: "history"; value: RoomHistoryVisibility };

export interface ModerationMember {
  userId: string;
  name: string;
  membership: "join" | "invite" | "ban" | "knock";
  powerLevel: number;
  canKick: boolean;
  canBan: boolean;
  canUnban: boolean;
  canSetPower: boolean;
}

export interface RoomModerationView {
  members: readonly ModerationMember[];
  canBan: boolean;
  canSetPower: boolean;
  maxPower: number;
  name?: string;
  topic?: string;
  joinRule?: string;
  history?: string;
  permissions: Record<RoomPermission, number>;
}
