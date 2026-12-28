import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GifPlaybackStore, GifUnreadTracker } from "@/src/ui/gif-playback";
import { GifImage } from "@/src/ui/GifImage";
import { setGifClickToPlay } from "@/src/ui/gif-preference";
import type { MessageViewModel } from "@/src/ui/types";

const gif = (id: string, override: Partial<MessageViewModel> = {}): MessageViewModel => ({
  id, senderId: "@friend:test", senderName: "Friend", body: "GIF", timestamp: 1,
  attachment: { kind: "image", mimeType: "image/gif", name: `${id}.gif` }, ...override,
});

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("GIF unread tracking", () => {
  it("preserves unread eligibility after receipts advance and decryption completes", () => {
    const store = new GifPlaybackStore("alice");
    const tracker = new GifUnreadTracker(store, "room");
    const encrypted = gif("encrypted", { attachment: undefined, decryptionState: "loading" });
    tracker.observe([gif("old"), encrypted, gif("new")], "encrypted");
    tracker.observe([gif("old"), gif("encrypted"), gif("new")]);
    expect(store.isPending("room", "old")).toBe(false);
    expect(store.isPending("room", "encrypted")).toBe(true);
    expect(store.isPending("room", "new")).toBe(true);
    store.flush();
    expect(new GifPlaybackStore("alice").isPending("room", "encrypted")).toBe(true);
    expect(new GifPlaybackStore("bob").isPending("room", "encrypted")).toBe(false);
  });

  it("registers arrivals but not prepended history, own messages, or other rooms", () => {
    const store = new GifPlaybackStore("alice");
    const tracker = new GifUnreadTracker(store, "room");
    tracker.observe([gif("old")]);
    tracker.observe([gif("history"), gif("old")]);
    tracker.observe([gif("history"), gif("old"), gif("new"), gif("mine", { isOwn: true })]);
    expect(store.isPending("room", "history")).toBe(false);
    expect(store.isPending("room", "new")).toBe(true);
    expect(store.isPending("room", "mine")).toBe(false);
    expect(store.isPending("other", "new")).toBe(false);
  });

  it("recognizes a new event inserted between known messages", () => {
    const store = new GifPlaybackStore("alice");
    const tracker = new GifUnreadTracker(store, "room");
    tracker.observe([gif("one"), gif("three")]);
    tracker.observe([gif("one"), gif("two"), gif("three")]);
    expect(store.isPending("room", "two")).toBe(true);
    expect(store.isPending("room", "one")).toBe(false);
  });

  it("recognizes a new GIF in an empty chat without treating loaded history as new", () => {
    const store = new GifPlaybackStore("alice");
    const live = new GifUnreadTracker(store, "live");
    live.observe([]);
    live.observe([gif("first")]);
    expect(store.isPending("live", "first")).toBe(true);
    const history = new GifUnreadTracker(store, "history");
    history.observe([]);
    history.observe([], undefined, true, true);
    history.observe([gif("old")]);
    expect(store.isPending("history", "old")).toBe(false);
  });

  it("bounds the in-memory still cache and distinguishes changed media", () => {
    const store = new GifPlaybackStore("alice");
    const still = new Blob([new Uint8Array(9 * 1024 * 1024)], { type: "image/png" });
    store.rememberStill("room", "first", "media-a", still);
    expect(store.getStill("room", "first", "media-b")).toBeUndefined();
    store.rememberStill("room", "second", "media-b", still);
    expect(store.getStill("room", "first", "media-a")).toBeUndefined();
    expect(store.getStill("room", "second", "media-b")).toBe(still);
  });

  it("keeps other tabs' played state when saving", () => {
    const first = new GifPlaybackStore("alice");
    first.register("room", gif("one"));
    first.flush();
    const second = new GifPlaybackStore("alice");
    first.markPlayed("room", "one");
    second.register("room", gif("two"));
    second.flush();
    expect(second.isPending("room", "one")).toBe(false);
    const restored = new GifPlaybackStore("alice");
    expect(restored.isPending("room", "one")).toBe(false);
    expect(restored.isPending("room", "two")).toBe(true);
  });

  it("does not replay when receipts change, on remount, or after reload", () => {
    const store = new GifPlaybackStore("alice");
    new GifUnreadTracker(store, "room").observe([gif("new")], "new");
    store.markPlayed("room", "new");
    new GifUnreadTracker(store, "room").observe([gif("new")], "new");
    expect(store.isPending("room", "new")).toBe(false);
    expect(new GifPlaybackStore("alice").isPending("room", "new")).toBe(false);
  });
});

describe("GIF playback", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("IntersectionObserver", undefined); });

  it("shows new GIFs still in click-to-play mode, while allowing manual play and pause", async () => {
    setGifClickToPlay(true);
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    const view = render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    fireEvent.click(screen.getByRole("button", { name: "Play new.gif" }));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    fireEvent.click(screen.getByRole("button", { name: "Pause new.gif" }));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    view.unmount();
    act(() => setGifClickToPlay(false));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
  });

  it("pauses playback when the setting changes in another tab", async () => {
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    act(() => {
      localStorage.setItem("delima:preference:gif-click-to-play", "true");
      window.dispatchEvent(new StorageEvent("storage", { key: "delima:preference:gif-click-to-play", newValue: "true" }));
    });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
  });

  it("pauses GIFs already playing when click-to-play is enabled", async () => {
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    act(() => setGifClickToPlay(true));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    fireEvent.click(screen.getByRole("button", { name: "Play new.gif" }));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
  });

  it("plays an unread GIF for 30 seconds, then manual playback continues", async () => {
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    fireEvent.load(screen.getByRole("img", { name: "new.gif" }));
    act(() => vi.advanceTimersByTime(29_999));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    fireEvent.click(screen.getByRole("button", { name: "Play new.gif" }));
    fireEvent.load(screen.getByRole("img", { name: "new.gif" }));
    act(() => vi.advanceTimersByTime(120_000));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    fireEvent.click(screen.getByRole("button", { name: "Pause new.gif" }));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    expect(store.isManual("room", "new")).toBe(false);
    expect(store.isPending("room", "new")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Play new.gif" }));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
  });

  it("keeps manual playback across a media remount within the same chat", async () => {
    const store = new GifPlaybackStore("alice");
    const view = render(<GifImage url="blob:animated" stillUrl="blob:still" name="old.gif" roomId="room" messageId="old" store={store} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "old.gif" })).toHaveAttribute("src", "blob:still");
    fireEvent.click(screen.getByRole("button", { name: "Play old.gif" }));
    view.unmount();
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="old.gif" roomId="room" messageId="old" store={store} />);
    expect(screen.getByRole("img", { name: "old.gif" })).toHaveAttribute("src", "blob:animated");
    fireEvent.load(screen.getByRole("img", { name: "old.gif" }));
    act(() => vi.advanceTimersByTime(90_000));
    expect(screen.getByRole("img", { name: "old.gif" })).toHaveAttribute("src", "blob:animated");
  });

  it("pauses a playing GIF on demand and keeps other rooms unchanged", () => {
    const store = new GifPlaybackStore("alice");
    render(<><GifImage url="blob:first" stillUrl="blob:first-still" name="first.gif" roomId="room" messageId="first" store={store} />
      <GifImage url="blob:second" stillUrl="blob:second-still" name="second.gif" roomId="room-other" messageId="second" store={store} /></>);
    fireEvent.click(screen.getByRole("button", { name: "Play first.gif" }));
    fireEvent.click(screen.getByRole("button", { name: "Play second.gif" }));
    act(() => store.pauseRoom("room"));
    expect(screen.getByRole("img", { name: "first.gif" })).toHaveAttribute("src", "blob:first-still");
    expect(screen.getByRole("img", { name: "second.gif" })).toHaveAttribute("src", "blob:second");
    expect(store.isManual("room", "first")).toBe(false);
    expect(store.isManual("room-other", "second")).toBe(true);
  });

  it("does not restart an unread GIF after manually pausing its automatic playback", async () => {
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Pause new.gif" }));
    await act(async () => { await Promise.resolve(); });
    expect(store.isPending("room", "new")).toBe(false);
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
  });

  it("stops and offers a retry when animated media fails to load", async () => {
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("broken"));
    render(<GifImage url="blob:broken" stillUrl="blob:still" name="broken.gif" roomId="room" messageId="broken" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.error(screen.getByRole("img", { name: "broken.gif" }));
    expect(screen.getByRole("status")).toHaveTextContent("GIF could not be played");
    expect(screen.getByRole("img", { name: "broken.gif" })).toHaveAttribute("src", "blob:still");
    fireEvent.click(screen.getByRole("button", { name: "Play broken.gif" }));
    expect(screen.getByRole("img", { name: "broken.gif" })).toHaveAttribute("src", "blob:broken");
  });

  it("keeps an unread GIF pending if the window becomes hidden while it loads", async () => {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    state.mockReturnValue("hidden");
    fireEvent.load(screen.getByRole("img", { name: "new.gif" }));
    expect(store.isPending("room", "new")).toBe(true);
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    state.mockRestore();
  });

  it("does not begin automatic playback until the document is visible", async () => {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const store = new GifPlaybackStore("alice");
    store.register("room", gif("new"));
    render(<GifImage url="blob:animated" stillUrl="blob:still" name="new.gif" roomId="room" messageId="new" store={store} autoPlay />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:still");
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.getByRole("img", { name: "new.gif" })).toHaveAttribute("src", "blob:animated");
    state.mockRestore();
  });
});
