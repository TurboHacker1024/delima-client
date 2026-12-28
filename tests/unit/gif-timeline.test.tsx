import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MessageViewModel, ConversationViewModel } from "@/src/ui/types";
import { GifPlaybackStore } from "@/src/ui/gif-playback";
import { makeGifStill } from "@/src/ui/GifImage";
import { setGifClickToPlay } from "@/src/ui/gif-preference";
import { Timeline } from "@/src/ui/Timeline";

vi.mock("@/src/ui/GifImage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/src/ui/GifImage")>();
  return { ...actual, makeGifStill: vi.fn(async () => new Blob(["still"], { type: "image/png" })) };
});

const attachment: MessageViewModel["attachment"] = { kind: "image", mimeType: "image/gif", name: "photo.gif", mxcUrl: "mxc://test/media" };
const message: MessageViewModel = { id: "$gif", eventId: "$gif", senderId: "@friend:test", senderName: "Friend", body: "photo.gif", timestamp: 1, attachment };
const view = (messages: readonly MessageViewModel[], firstUnreadMessageId?: string): ConversationViewModel => ({
  id: "room", name: "Room", messages, firstUnreadMessageId, timelineState: "ready", historyState: "complete",
});

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => blob instanceof Blob && blob.type === "image/png" ? "blob:still" : "blob:animated");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps a newly read GIF eligible while its attachment loads and never replays it on reopening", async () => {
  const store = new GifPlaybackStore("alice");
  let resolve!: (blob: Blob) => void;
  const onLoadAttachment = vi.fn(() => new Promise<Blob>((done) => { resolve = done; }));
  const rendered = render(<Timeline conversation={view([message], "$gif")} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  await act(async () => { await Promise.resolve(); });
  expect(onLoadAttachment).toHaveBeenCalledOnce();
  rendered.rerender(<Timeline conversation={view([message])} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  await act(async () => { resolve(new Blob(["gif"], { type: "image/gif" })); await Promise.resolve(); });
  expect(screen.getByRole("img", { name: "photo.gif" })).toHaveAttribute("src", "blob:animated");
  fireEvent.load(screen.getByRole("img", { name: "photo.gif" }));
  rendered.unmount();
  const nextLoad = vi.fn(async () => new Blob(["gif"], { type: "image/gif" }));
  render(<Timeline conversation={view([message])} gifPlaybackStore={store} onLoadAttachment={nextLoad} />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getByRole("img", { name: "photo.gif" })).toHaveAttribute("src", "blob:still");
  expect(makeGifStill).toHaveBeenCalledOnce();
});


it("remembers an unread encrypted event until its GIF decrypts", async () => {
  const store = new GifPlaybackStore("alice");
  const encrypted: MessageViewModel = { ...message, attachment: undefined, decryptionState: "loading", body: "Loading secure message…" };
  const onLoadAttachment = vi.fn(async () => new Blob(["gif"], { type: "image/gif" }));
  const rendered = render(<Timeline conversation={view([encrypted], "$gif")} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  expect(store.isPending("room", "$gif")).toBe(true);
  const encryptedFile = { url: "mxc://test/encrypted", key: { alg: "A256CTR", key_ops: ["encrypt", "decrypt"], kty: "oct", k: "key", ext: true }, iv: "iv", hashes: { sha256: "hash" }, v: "v2" };
  const decrypted: MessageViewModel = { ...message, attachment: { ...attachment!, mxcUrl: undefined, encryptedFile }, decryptionState: "ready" };
  rendered.rerender(<Timeline conversation={view([decrypted])} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(onLoadAttachment).toHaveBeenCalledOnce();
  expect(screen.getByRole("img", { name: "photo.gif" })).toHaveAttribute("src", "blob:animated");
});

it("aborts an attachment load on navigation without creating an object URL", async () => {
  const store = new GifPlaybackStore("alice");
  let resolve!: (blob: Blob) => void;
  let requestSignal: AbortSignal | undefined;
  const onLoadAttachment = vi.fn((_messageId: string, signal?: AbortSignal) => {
    requestSignal = signal;
    return new Promise<Blob>((done) => { resolve = done; });
  });
  const rendered = render(<Timeline conversation={view([message], "$gif")} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  await act(async () => { await Promise.resolve(); });
  rendered.unmount();
  expect(requestSignal?.aborted).toBe(true);
  await act(async () => { resolve(new Blob(["gif"], { type: "image/gif" })); await Promise.resolve(); });
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(store.isPending("room", "$gif")).toBe(true);
});


it("keeps a newly loaded unread GIF still until clicked when click-to-play is enabled", async () => {
  setGifClickToPlay(true);
  const store = new GifPlaybackStore("alice");
  let resolve!: (blob: Blob) => void;
  const onLoadAttachment = vi.fn(() => new Promise<Blob>((done) => { resolve = done; }));
  render(<Timeline conversation={view([message], "$gif")} gifPlaybackStore={store} onLoadAttachment={onLoadAttachment} />);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { resolve(new Blob(["gif"], { type: "image/gif" })); await Promise.resolve(); });
  expect(screen.getByRole("img", { name: "photo.gif" })).toHaveAttribute("src", "blob:still");
  fireEvent.click(screen.getByRole("button", { name: "Play photo.gif" }));
  expect(screen.getByRole("img", { name: "photo.gif" })).toHaveAttribute("src", "blob:animated");
});
