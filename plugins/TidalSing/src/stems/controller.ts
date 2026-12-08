import { PlayState, type MediaItem } from "@luna/lib";

import { StemPlayer } from "../audio/stemPlayer";
import type { VocalReducer } from "../audio/vocalReducer";
import { settings } from "../storage";
import { loadStems, prepare, waitForStems } from "./client";

export type AiState = "off" | "working" | "ready" | "error";
export type AiStatus = { state: AiState; text: string; detail?: string };

/**
 * Gets AI-separated stems for the playing track from the helper and swaps them in for the
 * center remover once they're ready. Prefetches the next track in the queue.
 */
export class StemsController {
	private player?: StemPlayer;
	private trackId?: string;
	private token = 0;

	constructor(
		private readonly reducer: VocalReducer,
		private readonly onStatus: (s: AiStatus) => void,
	) {}

	async loadFor(item: MediaItem) {
		const token = ++this.token;
		this.drop();
		const id = String(item.id);
		this.trackId = id;
		if (!settings.aiStems) return this.onStatus({ state: "off", text: "" });
		const live = () => token === this.token;
		try {
			this.onStatus({ state: "working", text: "AI: preparing…" });
			await prepare(item, true);
			if (!live()) return;
			this.prefetchNext();
			const ok = await waitForStems(
				id,
				(s) => {
					if (!live()) return;
					const pct = Math.round(s.progress * 100);
					const text = s.state === "queued" ? "AI: waiting…" : s.state === "running" ? `AI: separating ${pct}%${s.eta ? ` · ~${s.eta}s` : ""}` : "AI: loading…";
					this.onStatus({ state: "working", text, detail: "Until it's ready, the basic vocal remover is used" });
				},
				() => !live(),
			);
			if (!ok || !live()) return;
			this.onStatus({ state: "working", text: "AI: loading…" });
			const stems = await loadStems(id, this.reducer.ctx);
			if (!live()) return;
			this.player = new StemPlayer(this.reducer.ctx, stems);
			this.apply();
			this.onStatus({ state: "ready", text: "AI vocals", detail: "Vocals separated by the AI model" });
		} catch (e) {
			if (!live()) return;
			const message = e instanceof Error ? e.message : String(e);
			this.onStatus({ state: "error", text: "AI unavailable", detail: `${message}. Using the basic vocal remover.` });
		}
	}

	/** Swap the stems in, if they're loaded and the reducer is routing TIDAL's audio. */
	apply() {
		if (this.player && this.reducer.isEnabled) this.reducer.useStems(this.player);
	}

	/** Follow TIDAL's playback. Call every animation frame. */
	frame() {
		const player = this.player;
		if (!player || !this.reducer.usingStems) return;
		// Between tracks TIDAL already reports the next song's time; don't play the old stems over it
		const playingId = String(PlayState.playbackContext?.actualProductId ?? this.trackId);
		player.sync(PlayState.currentTime, PlayState.playing && playingId === this.trackId);
	}

	private prefetchNext() {
		PlayState.nextMediaItem()
			.then((next) => {
				if (next && next.contentType !== "video") return prepare(next, false);
			})
			.catch(() => {});
	}

	private drop() {
		this.reducer.useStems(undefined);
		this.player?.dispose();
		this.player = undefined;
	}

	dispose() {
		this.token++;
		this.drop();
	}
}
