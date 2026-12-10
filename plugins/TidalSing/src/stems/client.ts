import type { MediaItem } from "@luna/lib";

import { settings } from "../storage";
import { startHelper } from "./helperProcess.native";

export const HELPER_PORT = 47823;
const BASE = `http://127.0.0.1:${HELPER_PORT}`;

export type Quality = "fast" | "best";
export type StemStatus = { state: "missing" | "queued" | "running" | "done" | "error"; progress: number; eta?: number; error?: string };
export type Stems = { vocals: AudioBuffer; instrumental: AudioBuffer };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
	return res.json() as Promise<T>;
}

export type Health = {
	ok: boolean;
	version: string;
	device?: "cuda" | "directml" | "cpu";
	deviceName?: string;
	/** speed = seconds of processing per second of audio */
	qualities?: Record<Quality, { model: string; speed: number }>;
	cacheDir: string;
};
let health: Health | undefined;

/** Is the helper up? Starts it from the configured folder if not. */
export async function ensureHelper(): Promise<Health> {
	try {
		return (health = await json<Health>("/health"));
	} catch {
		health = undefined;
	}
	if (!settings.helperDir) throw new Error("Set up the AI helper (tidal-sing-helper.zip from the TIDAL Sing releases), then set its folder in TidalSing settings");
	const started = await startHelper(settings.helperDir, HELPER_PORT);
	if (!started.ok) throw new Error(started.message);
	// Python + model import takes a few seconds
	for (let i = 0; i < 60; i++) {
		await sleep(500);
		try {
			return (health = await json<Health>("/health"));
		} catch {
			// not up yet
		}
	}
	throw new Error("Helper didn't start");
}

export const status = (id: string, quality: Quality) => json<StemStatus>(`/status/${encodeURIComponent(id)}?quality=${quality}`);

const submit = (id: string, quality: Quality, priority: number) =>
	json<StemStatus>("/separate", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ trackId: id, quality, priority }),
	});

const preparing = new Map<string, Promise<void>>();
/** The latest prepare per track id, so prepares for the same track run one after another. */
const lastForTrack = new Map<string, Promise<void>>();

/**
 * Make sure the helper has (or is making) stems for a track in each of `jobs`' qualities:
 * download the lossless source into its cache if needed, then queue them. Lower priority numbers
 * run first.
 */
export function prepare(item: MediaItem, jobs: { quality: Quality; priority: number }[]): Promise<void> {
	const id = String(item.id);
	const key = `${id}:${jobs.map((j) => j.quality + j.priority).join()}`;
	let p = preparing.get(key);
	if (!p) {
		// One prepare per track at a time: two at once could both download source.flac into the
		// same file, and the helper could start on a half-written one (e.g. skipping to a song
		// that's still being prefetched)
		const before = lastForTrack.get(id)?.catch(() => {});
		p = (async () => {
			await before;
			const h = await ensureHelper();
			let downloaded = false;
			for (const j of jobs) {
				let r = await submit(id, j.quality, j.priority);
				// The helper deletes the source once nothing needs it; fetch it again for new jobs
				if (r.state === "error" && r.error === "source.flac not found" && !downloaded) {
					await item.download([h.cacheDir, id, "source.flac"], "LOSSLESS");
					downloaded = true;
					r = await submit(id, j.quality, j.priority);
				}
				if (r.state === "error") throw new Error(r.error);
			}
		})().finally(() => {
			preparing.delete(key);
			if (lastForTrack.get(id) === p) lastForTrack.delete(id);
		});
		preparing.set(key, p);
		lastForTrack.set(id, p);
	}
	return p;
}

/** Wait for stems, reporting progress. Throws on helper errors. */
export async function waitForStems(id: string, quality: Quality, onProgress: (s: StemStatus) => void, isCancelled: () => boolean): Promise<boolean> {
	while (!isCancelled()) {
		const s = await status(id, quality);
		onProgress(s);
		if (s.state === "done") return true;
		if (s.state === "error") throw new Error(s.error ?? "separation failed");
		if (s.state === "missing") throw new Error("helper lost the track");
		await sleep(1000);
	}
	return false;
}

/** Fetch and decode both stems. */
export async function loadStems(id: string, quality: Quality, ctx: BaseAudioContext): Promise<Stems> {
	const get = async (stem: string) => {
		const res = await fetch(`${BASE}/stems/${encodeURIComponent(id)}/${stem}?quality=${quality}`);
		if (!res.ok) throw new Error(`stem ${stem}: HTTP ${res.status}`);
		return ctx.decodeAudioData(await res.arrayBuffer());
	};
	const [vocals, instrumental] = await Promise.all([get("vocals"), get("instrumental")]);
	return { vocals, instrumental };
}

/** Keep the helper from shutting itself down while TIDAL is open. */
export async function ping() {
	try {
		await json("/health");
	} catch {
		// not running; ensureHelper starts it when needed
	}
}
