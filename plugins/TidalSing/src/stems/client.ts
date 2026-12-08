import type { MediaItem } from "@luna/lib";

import { settings } from "../storage";
import { startHelper } from "./helperProcess.native";

export const HELPER_PORT = 47823;
const BASE = `http://127.0.0.1:${HELPER_PORT}`;

export type StemStatus = { state: "missing" | "queued" | "running" | "done" | "error"; progress: number; eta?: number; error?: string };
export type Stems = { vocals: AudioBuffer; instrumental: AudioBuffer };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
	return res.json() as Promise<T>;
}

type Health = { ok: boolean; version: string; model: string; cacheDir: string };
let health: Health | undefined;

/** Is the helper up? Starts it from the configured folder if not. */
export async function ensureHelper(): Promise<Health> {
	try {
		return (health = await json<Health>("/health"));
	} catch {
		health = undefined;
	}
	if (!settings.helperDir) throw new Error("Set the helper folder in TidalSing settings");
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

export const status = (id: string) => json<StemStatus>(`/status/${encodeURIComponent(id)}`);

const submit = (id: string, priority: boolean) =>
	json<StemStatus>("/separate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trackId: id, priority }) });

const preparing = new Map<string, Promise<void>>();

/**
 * Make sure the helper has (or is making) stems for a track: download the lossless source into
 * its cache and queue it. `priority` puts it in front of prefetched tracks.
 */
export function prepare(item: MediaItem, priority: boolean): Promise<void> {
	const id = String(item.id);
	let p = preparing.get(id);
	if (!p) {
		p = (async () => {
			const h = await ensureHelper();
			const s = await status(id);
			if (s.state === "done" || s.state === "queued" || s.state === "running") {
				if (priority) await submit(id, true);
				return;
			}
			await item.download([h.cacheDir, id, "source.flac"], "LOSSLESS");
			const r = await submit(id, priority);
			if (r.state === "error") throw new Error(r.error);
		})().finally(() => preparing.delete(id));
		preparing.set(id, p);
	}
	return p;
}

/** Wait for stems, reporting progress. Throws on helper errors. */
export async function waitForStems(id: string, onProgress: (s: StemStatus) => void, isCancelled: () => boolean): Promise<boolean> {
	while (!isCancelled()) {
		const s = await status(id);
		onProgress(s);
		if (s.state === "done") return true;
		if (s.state === "error") throw new Error(s.error ?? "separation failed");
		if (s.state === "missing") throw new Error("helper lost the track");
		await sleep(1000);
	}
	return false;
}

/** Fetch and decode both stems. */
export async function loadStems(id: string, ctx: BaseAudioContext): Promise<Stems> {
	const get = async (stem: string) => {
		const res = await fetch(`${BASE}/stems/${encodeURIComponent(id)}/${stem}`);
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
