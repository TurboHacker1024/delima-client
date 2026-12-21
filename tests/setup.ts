import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";

// Node exposes an experimental, undefined localStorage accessor unless a file
// flag is supplied. Use a deterministic in-memory Storage implementation.
const localValues = new Map<string, string>();
const testLocalStorage: Storage = {
  get length() {
    return localValues.size;
  },
  clear: () => localValues.clear(),
  getItem: (key) => localValues.get(key) ?? null,
  key: (index) => [...localValues.keys()][index] ?? null,
  removeItem: (key) => localValues.delete(key),
  setItem: (key, value) => localValues.set(key, String(value)),
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: testLocalStorage,
});
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: testLocalStorage,
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

if (typeof Blob !== "undefined" && typeof Blob.prototype.stream !== "function") {
  Blob.prototype.stream = function stream() {
    const bufferPromise = this.arrayBuffer();
    return new ReadableStream({
      async start(controller) {
        try {
          controller.enqueue(new Uint8Array(await bufferPromise));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
  };
}
