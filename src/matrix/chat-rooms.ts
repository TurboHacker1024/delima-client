import type { MatrixSdkRoom } from "./sdk-types";

export function isNonChatRoomType(type: unknown): boolean {
  return type === "m.space" || type === "org.matrix.msc3417.call" || type === "io.element.video";
}

export function isKnownNonChatRoom(room: Pick<MatrixSdkRoom, "currentState" | "getType" | "isSpaceRoom">): boolean {
  // Only creation state identifies a Space. A chat can belong to a Space
  // and still has its own membership, timeline, and settings.
  if (room.currentState) {
    const state = room.currentState.getStateEvents("m.room.create", "");
    const create = Array.isArray(state)
      ? state.find((event) => event.getStateKey?.() === "")
      : state;
    return isNonChatRoomType(create?.getContent().type);
  }
  return isNonChatRoomType(room.getType?.()) || room.isSpaceRoom?.() === true;
}

export function isMatrixChat(room: MatrixSdkRoom): boolean {
  const membership = room.getMyMembership?.();
  return !isKnownNonChatRoom(room) && (membership === undefined || membership === "join" || membership === "invite");
}
