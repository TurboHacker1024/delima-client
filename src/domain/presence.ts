/** Matrix.org account presence is not useful for status indicators. */
export function supportsPresenceIndicator(userId: string): boolean {
  if (!userId.startsWith("@")) return true;
  const separator = userId.indexOf(":");
  if (separator < 2) return true;
  const server = userId.slice(separator + 1).toLowerCase();
  return server !== "matrix.org" && !/^matrix\.org:\d+$/u.test(server);
}
