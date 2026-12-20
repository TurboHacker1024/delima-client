const keyName = "delima:giphy:key";
const apiRoot = "https://api.giphy.com/v1/gifs";

export interface GiphyGif {
  readonly id: string;
  readonly title: string;
  readonly page: string;
  readonly image: string;
}

export function readGiphyKey(): string {
  try {
    return localStorage.getItem(keyName) ?? process.env.NEXT_PUBLIC_DELIMA_GIPHY_API_KEY ?? "";
  } catch {
    return process.env.NEXT_PUBLIC_DELIMA_GIPHY_API_KEY ?? "";
  }
}

export function saveGiphyKey(key: string): void {
  if (key) localStorage.setItem(keyName, key);
  else localStorage.removeItem(keyName);
}

export function giphyId(link: string): string | undefined {
  try {
    const url = new URL(link.trim());
    if (url.origin !== "https://giphy.com" || url.username || url.password) return undefined;
    return /^\/gifs\/(?:[a-zA-Z0-9_-]+-)?([a-zA-Z0-9]{5,60})\/?$/u.exec(url.pathname)?.[1];
  } catch {
    return undefined;
  }
}

function mediaUrl(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  try {
    const parsed = new URL(input);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password &&
        /^(?:(?:media\d*|i)\.)giphy\.com$/u.test(parsed.hostname)) return input;
  } catch {
    // Only render URLs returned by GIPHY on its media CDN.
  }
}

interface GiphyResponseItem {
  id?: string;
  title?: string;
  url?: string;
  images?: { fixed_width?: { url?: string }; original?: { url?: string } };
}

async function request(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
  const key = readGiphyKey();
  if (!key) throw new Error("Add a GIPHY API key to load GIFs.");
  const url = new URL(apiRoot + path);
  url.search = new URLSearchParams({ ...params, api_key: key }).toString();
  const response = await fetch(url, { signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
  if (response.status === 401 || response.status === 403) throw new Error("GIPHY rejected the API key.");
  if (response.status === 429) throw new Error("GIPHY’s request limit was reached. Try again later.");
  if (!response.ok) throw new Error("GIPHY couldn’t load GIFs right now.");
  return (await response.json()).data;
}

function normalizeGif(item: GiphyResponseItem | null | undefined): GiphyGif | undefined {
  if (!item?.id || !item.url || giphyId(item.url) !== item.id) return undefined;
  const image = mediaUrl(item.images?.fixed_width?.url ?? item.images?.original?.url);
  if (!image) return undefined;
  return { id: item.id, title: String(item.title || "GIF").slice(0, 120), page: item.url, image };
}

export async function searchGiphy(query: string, signal: AbortSignal): Promise<GiphyGif[]> {
  const results = await request(query ? "/search" : "/trending", {
    rating: "pg",
    limit: "24",
    ...(query ? { q: query, lang: "en" } : {}),
  }, signal);
  if (!Array.isArray(results)) throw new Error("GIPHY returned an unexpected response.");
  return results.flatMap((item) => {
    const gif = normalizeGif(item);
    return gif ? [gif] : [];
  });
}

export async function loadGiphy(id: string, signal: AbortSignal): Promise<GiphyGif> {
  const gif = normalizeGif(await request("/" + encodeURIComponent(id), { rating: "pg" }, signal) as GiphyResponseItem);
  if (!gif || gif.id !== id) throw new Error("This GIF is unavailable.");
  return gif;
}
