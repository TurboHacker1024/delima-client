import { afterEach, expect, it, vi } from "vitest";
import { observeImageVisibility, whenImageVisible } from "@/src/ui/image-preview-loading";

afterEach(() => vi.unstubAllGlobals());

it("shares an observer, loads once, and preserves other subscribers on repeated cleanup", () => {
  let deliver!: IntersectionObserverCallback;
  const observe = vi.fn();
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  const create = vi.fn(function (callback: IntersectionObserverCallback) {
    deliver = callback;
    return { observe, unobserve, disconnect };
  });
  vi.stubGlobal("IntersectionObserver", create);
  const first = document.createElement("div");
  const second = document.createElement("div");
  const load = vi.fn();
  const visibility = vi.fn();
  const stopLoading = whenImageVisible(first, load);
  const stopWatching = observeImageVisibility(second, visibility);
  expect(create).toHaveBeenCalledOnce();
  deliver([{ target: first, isIntersecting: false }, { target: second, isIntersecting: true }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
  expect(load).not.toHaveBeenCalled();
  expect(visibility).toHaveBeenCalledWith(true);
  deliver([{ target: first, isIntersecting: true }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
  expect(load).toHaveBeenCalledOnce();
  stopLoading();
  deliver([{ target: second, isIntersecting: false }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
  expect(visibility).toHaveBeenLastCalledWith(false);
  stopWatching();
  expect(disconnect).toHaveBeenCalledOnce();
});
