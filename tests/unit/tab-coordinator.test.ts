import { describe, expect, it, vi } from "vitest";
import { DelimaTabCoordinator } from "@/src/services/tab-coordinator";

interface TestChannel {
  readonly channel: BroadcastChannel;
  readonly close: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
}

function pairedChannels(): readonly [TestChannel, TestChannel] {
  type Listener = (event: MessageEvent<unknown>) => void;
  const listeners = [new Set<Listener>(), new Set<Listener>()] as const;

  const create = (index: 0 | 1): TestChannel => {
    const close = vi.fn();
    const removeEventListener = vi.fn(
      (_type: string, listener: EventListenerOrEventListenerObject) => {
        listeners[index].delete(listener as Listener);
      },
    );
    const channel = {
      addEventListener: vi.fn(
        (_type: string, listener: EventListenerOrEventListenerObject) => {
          listeners[index].add(listener as Listener);
        },
      ),
      removeEventListener,
      postMessage: vi.fn((data: unknown) => {
        for (const listener of listeners[index === 0 ? 1 : 0]) {
          listener(new MessageEvent("message", { data }));
        }
      }),
      close,
    } as unknown as BroadcastChannel;
    return { channel, close, removeEventListener };
  };

  return [create(0), create(1)];
}

function sharedLocks(): LockManager {
  let held = false;
  return {
    request: vi.fn(async <T>(
      _name: string,
      _options: LockOptions,
      callback: (lock: Lock | null) => Promise<T> | T,
    ) => {
      if (held) return callback(null);
      held = true;
      try {
        return await callback({ name: "delima", mode: "exclusive" } as Lock);
      } finally {
        held = false;
      }
    }),
  } as unknown as LockManager;
}

describe("DelimaTabCoordinator", () => {
  it("allows one session-sync leader and lets a follower take over after release", async () => {
    const locks = sharedLocks();
    const first = new DelimaTabCoordinator({ locks });
    const second = new DelimaTabCoordinator({ locks });

    await expect(first.claim("session-a")).resolves.toBe("leader");
    await expect(second.claim("session-a")).resolves.toBe("follower");
    expect(first.isLeader).toBe(true);
    expect(second.isLeader).toBe(false);

    await first.release();
    await expect(second.claim("session-a")).resolves.toBe("leader");
    await second.release();
  });

  it("propagates normalized blocked-user snapshots to another tab", () => {
    const [firstChannel, secondChannel] = pairedChannels();
    const first = new DelimaTabCoordinator({ channel: firstChannel.channel });
    const second = new DelimaTabCoordinator({ channel: secondChannel.channel });
    const listener = vi.fn();
    second.subscribeBlockedUsers(listener);

    first.broadcastBlockedUsers("session-a", [
      "@zulu:example.test",
      "@alpha:example.test",
      "@zulu:example.test",
      "",
    ]);

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith("session-a", [
      "@alpha:example.test",
      "@zulu:example.test",
    ]);

    first.dispose();
    second.dispose();
  });

  it("removes channel listeners and stops delivery after disposal", () => {
    const [firstChannel, secondChannel] = pairedChannels();
    const first = new DelimaTabCoordinator({ channel: firstChannel.channel });
    const second = new DelimaTabCoordinator({ channel: secondChannel.channel });
    const listener = vi.fn();
    second.subscribeBlockedUsers(listener);

    second.dispose();
    first.broadcastBlockedUsers("session-a", ["@blocked:example.test"]);

    expect(listener).not.toHaveBeenCalled();
    expect(secondChannel.removeEventListener).toHaveBeenCalledOnce();
    expect(secondChannel.removeEventListener).toHaveBeenCalledWith(
      "message",
      expect.any(Function),
    );
    expect(secondChannel.close).toHaveBeenCalledOnce();

    first.dispose();
  });
});
