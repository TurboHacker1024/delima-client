import { describe, expect, it, vi } from "vitest";
import {
  ignoredUserIdsForClient,
  isIgnoredUser,
  isIgnoredUserListEvent,
} from "@/src/matrix/ignored-users";
import type { MatrixSdkClient, MatrixSdkEvent } from "@/src/matrix/sdk-types";

const BLOCKED = "@blocked:example.test";
const OTHER = "@other:example.test";

function accountData(content: Record<string, unknown>): MatrixSdkEvent {
  return {
    getId: () => "$ignored-users",
    getSender: () => "@me:example.test",
    getRoomId: () => undefined,
    getTs: () => 1,
    getType: () => "m.ignored_user_list",
    getContent: () => content,
    isRedacted: () => false,
  };
}

function client(overrides: Partial<MatrixSdkClient>): MatrixSdkClient {
  return {
    on: vi.fn(),
    off: vi.fn(),
    startClient: vi.fn(),
    stopClient: vi.fn(),
    getUserId: () => "@me:example.test",
    getRooms: () => [],
    getRoom: () => null,
    ...overrides,
  };
}

describe("Matrix ignored-user account data", () => {
  it("prefers the SDK's canonical ignored-user list and normalizes it", () => {
    const getAccountData = vi.fn(() =>
      accountData({ ignored_users: { [OTHER]: {} } }),
    );
    const testClient = client({
      getIgnoredUsers: () => [BLOCKED, ` ${OTHER} `, "not-a-mxid"],
      getAccountData,
    });

    expect([...ignoredUserIdsForClient(testClient)]).toEqual([BLOCKED, OTHER]);
    expect(getAccountData).not.toHaveBeenCalled();
    expect(isIgnoredUser(testClient, BLOCKED)).toBe(true);
    expect(isIgnoredUser(testClient, "@allowed:example.test")).toBe(false);
    expect(isIgnoredUser(testClient, undefined)).toBe(false);
  });

  it("falls back to m.ignored_user_list for older SDK facades", () => {
    const testClient = client({
      getAccountData: (type) =>
        type === "m.ignored_user_list"
          ? accountData({ ignored_users: { [BLOCKED]: {}, [OTHER]: {} } })
          : undefined,
    });

    expect([...ignoredUserIdsForClient(testClient)]).toEqual([BLOCKED, OTHER]);
  });

  it("fails closed to an empty set for malformed or throwing account data", () => {
    expect(
      ignoredUserIdsForClient(
        client({
          getIgnoredUsers: () => {
            throw new Error("damaged cache");
          },
          getAccountData: () => accountData({ ignored_users: null }),
        }),
      ).size,
    ).toBe(0);
    expect(
      ignoredUserIdsForClient(
        client({
          getAccountData: () => {
            throw new Error("unavailable");
          },
        }),
      ).size,
    ).toBe(0);
  });

  it("recognizes only the standard global account-data event", () => {
    expect(isIgnoredUserListEvent("m.ignored_user_list")).toBe(true);
    expect(isIgnoredUserListEvent("m.direct")).toBe(false);
    expect(isIgnoredUserListEvent(undefined)).toBe(false);
  });
});
