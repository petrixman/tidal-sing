import { PlayState, redux, type MediaItem } from "@luna/lib";

import { StemPlayer } from "../audio/stemPlayer";
import type { VocalReducer } from "../audio/vocalReducer";
import { exactMediaTime } from "../playback";
import { settings } from "../storage";
import { ensureHelper, loadStems, prepare, status, waitForStems, type Health, type Quality } from "./client";

/** "auto" only uses the best model when it keeps up with playback (seconds per second of audio). */
const MAX_AUTO_BEST_SPEED = 1;

/** Which qualities to make, in the order to play them. */
export function qualityPlan(h: Health): Quality[] {
	// Older helpers only know one model
	if (!h.qualities) return ["fast"];
	const want = settings.aiQuality;
	if (want === "fast") return ["fast"];
	// On an NVIDIA GPU the best model is quick enough to go straight to
	if (h.device === "cuda") return ["best"];
	if (want === "auto" && h.qualities.best.speed > MAX_AUTO_BEST_SPEED) return ["fast"];
	return ["fast", "best"];
}

const formatEta = (s: number) => (s < 90 ? `${s}s` : `${Math.round(s / 60)} min`);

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
			const plan = qualityPlan(await ensureHelper());
			if (!live()) return;
			// Current song first; its high-quality pass waits behind the next song's quick one
			await prepare(item, plan.map((quality, i) => ({ quality, priority: i === 0 ? 0 : 2 })));
			if (!live()) return;
			this.prefetchNext(plan);
			const top = plan[plan.length - 1];
			const topDone = (await status(id, top)).state === "done";
			for (const quality of topDone ? [top] : plan) {
				const upgrading = !!this.player;
				const ok = await waitForStems(
					id,
					quality,
					(s) => {
						if (!live()) return;
						const pct = Math.round(s.progress * 100);
						const eta = s.eta ? ` · ~${formatEta(s.eta)}` : "";
						if (upgrading) {
							const text = s.state === "running" ? `AI vocals · HQ ${pct}%` : "AI vocals · HQ queued";
							return this.onStatus({ state: "ready", text, detail: `Making a higher-quality version${eta}; it swaps in when ready` });
						}
						const text = s.state === "queued" ? `AI: waiting${eta}` : s.state === "running" ? `AI: separating ${pct}%${eta}` : "AI: loading…";
						this.onStatus({ state: "working", text, detail: "Until it's ready, the basic vocal remover is used" });
					},
					() => !live(),
				);
				if (!ok || !live()) return;
				if (!upgrading) this.onStatus({ state: "working", text: "AI: loading…" });
				const stems = await loadStems(id, quality, this.reducer.ctx);
				if (!live()) return;
				const old = this.player;
				this.player = new StemPlayer(this.reducer.ctx, stems);
				this.apply();
				old?.dispose();
				const hq = quality === "best";
				this.onStatus({
					state: "ready",
					text: hq ? "AI vocals · HQ" : "AI vocals",
					detail: hq ? "Vocals separated by the high-quality AI model (BS-Roformer)" : "Vocals separated by the fast AI model (MDX-Net HQ 5)",
				});
			}
		} catch (e) {
			if (!live()) return;
			const message = e instanceof Error ? e.message : String(e);
			// Keep fast stems that already work if only the upgrade failed
			if (this.player) return this.onStatus({ state: "ready", text: "AI vocals", detail: `High-quality pass failed: ${message}` });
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
		const pc = redux.store.getState().playbackControls;
		this.reducer.setListeningVolume(pc.muted ? 0 : pc.volume / 100);
		// Between tracks TIDAL already reports the next song's time; don't play the old stems over it
		const playingId = String(PlayState.playbackContext?.actualProductId ?? this.trackId);
		// The <video> clock is sample-accurate; TIDAL's reported time jitters by ~100 ms
		const exact = exactMediaTime();
		player.sync(exact ?? PlayState.currentTime, exact !== undefined && playingId === this.trackId);
	}

	private prefetchNext(plan: Quality[]) {
		PlayState.nextMediaItem()
			.then((next) => {
				if (next && next.contentType !== "video") return prepare(next, plan.map((quality, i) => ({ quality, priority: i === 0 ? 1 : 3 })));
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
