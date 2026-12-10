import type { MediaItem } from "@luna/lib";

import { parseLrc, parsePlain } from "./lrc";
import type { Lyrics } from "./types";

export interface ProviderOptions {
	useLrclib: boolean;
	estimateWords: boolean;
}

interface TrackInfo {
	id: string | number;
	title: string;
	artist?: string;
	album?: string;
	duration?: number;
}

const cache = new Map<string, Lyrics>();

async function trackInfo(item: MediaItem): Promise<TrackInfo> {
	const [title, artist, album] = await Promise.all([
		item.title(),
		item.artist().then((a) => a?.name).catch(() => undefined),
		item.album().then((a) => a?.title()).catch(() => undefined),
	]);
	return { id: item.id, title, artist, album, duration: item.duration };
}

/**
 * Provider chain: TIDAL synced → LRCLIB synced → TIDAL plain → LRCLIB plain → none.
 * Results are cached per track and options.
 */
export async function getLyrics(item: MediaItem, opts: ProviderOptions): Promise<Lyrics> {
	const key = `${item.id}|${opts.useLrclib}|${opts.estimateWords}`;
	const cached = cache.get(key);
	if (cached) return cached;

	const parse = { estimate: opts.estimateWords, duration: item.duration };
	let plain: Lyrics | undefined;

	const tidal = await item.lyrics().catch(() => undefined);
	if (tidal?.subtitles?.trim()) {
		const result: Lyrics = {
			synced: true,
			lines: parseLrc(tidal.subtitles, parse),
			source: "tidal",
			provider: tidal.lyricsProvider,
			isRightToLeft: tidal.isRightToLeft,
		};
		cache.set(key, result);
		return result;
	}
	if (tidal?.lyrics?.trim()) {
		plain = { synced: false, lines: parsePlain(tidal.lyrics), source: "tidal", provider: tidal.lyricsProvider, isRightToLeft: tidal.isRightToLeft };
	}

	if (opts.useLrclib) {
		const lrclib = await fetchLrclib(await trackInfo(item)).catch(() => undefined);
		if (lrclib?.syncedLyrics?.trim()) {
			const result: Lyrics = { synced: true, lines: parseLrc(lrclib.syncedLyrics, parse), source: "lrclib" };
			cache.set(key, result);
			return result;
		}
		if (!plain && lrclib?.plainLyrics?.trim()) {
			plain = { synced: false, lines: parsePlain(lrclib.plainLyrics), source: "lrclib" };
		}
	}

	// Don't cache "nothing found": it may have been a network error, so try again next time
	if (plain) cache.set(key, plain);
	return plain ?? { synced: false, lines: [], source: "none" };
}

const LRCLIB_TIMEOUT_MS = 8000;
const lrclib = (path: string, params: URLSearchParams) => fetch(`https://lrclib.net/api/${path}?${params}`, { signal: AbortSignal.timeout(LRCLIB_TIMEOUT_MS) });

interface LrclibResponse {
	syncedLyrics?: string | null;
	plainLyrics?: string | null;
	instrumental?: boolean;
}

/** https://lrclib.net/docs: exact match first, then search with a duration tolerance. */
async function fetchLrclib(info: TrackInfo): Promise<LrclibResponse | undefined> {
	if (!info.artist) return undefined;
	const params = new URLSearchParams({ track_name: info.title, artist_name: info.artist });
	if (info.album) params.set("album_name", info.album);
	if (info.duration) params.set("duration", String(Math.round(info.duration)));

	const exactRes = await lrclib("get", params);
	const exact = exactRes.ok ? ((await exactRes.json()) as LrclibResponse) : undefined;
	// An exact match with only plain lyrics: another upload of the song may be synced
	if (exact?.syncedLyrics?.trim()) return exact;

	const search = await lrclib("search", new URLSearchParams({ track_name: info.title, artist_name: info.artist })).catch(() => undefined);
	if (!search?.ok) return exact;
	const results = (await search.json()) as (LrclibResponse & { duration?: number })[];
	const close = results.filter((r) => !info.duration || !r.duration || Math.abs(r.duration - info.duration) <= 3);
	return close.find((r) => r.syncedLyrics?.trim()) ?? exact ?? close[0];
}
