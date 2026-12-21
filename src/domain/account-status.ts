export const accountStatuses = ["online", "idle", "dnd", "offline"] as const;
export type AccountStatus = typeof accountStatuses[number];
export const matrixDndStatusMessage = "Do not disturb";

export const accountStatusLabels: Record<AccountStatus, string> = {
  online: "Online",
  idle: "Idle",
  dnd: matrixDndStatusMessage,
  offline: "Offline",
};
