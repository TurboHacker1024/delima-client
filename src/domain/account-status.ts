export const accountStatuses = ["online", "idle", "dnd", "offline"] as const;
export type AccountStatus = typeof accountStatuses[number];

export const accountStatusLabels: Record<AccountStatus, string> = {
  online: "Online",
  idle: "Idle",
  dnd: "Do not disturb",
  offline: "Offline",
};
