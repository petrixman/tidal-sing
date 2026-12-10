import { PlayState } from "@luna/lib";

/** Live list, kept up to date by the browser: much cheaper than querying the DOM every frame. */
const videos = document.getElementsByTagName("video");
let found: HTMLVideoElement | undefined;
let foundAt = -1;

/** The <video> Shaka is playing the current track into, when TIDAL uses its web player. */
export function activeTrackVideo(): HTMLVideoElement | undefined {
	// Several callers ask every animation frame; look once per frame
	const now = performance.now();
	if (now - foundAt < 4) return found;
	foundAt = now;
	return (found = findTrackVideo());
}

function findTrackVideo(): HTMLVideoElement | undefined {
	let best: HTMLVideoElement | undefined;
	for (const v of videos) {
		if (v.className !== "" || !v.src && !v.srcObject && v.readyState === 0) continue;
		if (!v.paused) return v;
		if (v.currentTime > 0 && !best) best = v;
	}
	return best;
}

/**
 * Exact media position when TIDAL plays through its web player: the <video> element's clock,
 * which is sample-accurate. TIDAL's own reported position updates in coarse steps (~250 ms).
 */
export function exactMediaTime(): number | undefined {
	const v = activeTrackVideo();
	return v && !v.paused ? v.currentTime : undefined;
}

/**
 * Smooth playback clock in seconds.
 *
 * `PlayState.currentTime` reads the active player (native or shaka). The native player only
 * reports a new position a few times per second, so between reports we extrapolate with
 * `performance.now()` while playing. A jump larger than SEEK_THRESHOLD is treated as a seek
 * and taken as-is; small backwards corrections are smoothed to avoid jitter.
 */
export class PlaybackClock {
	private lastRaw = -1;
	private lastRawAt = 0;
	private lastOut = 0;

	private static readonly MAX_EXTRAPOLATE = 1.0;
	private static readonly SEEK_THRESHOLD = 0.75;

	/** Current position in seconds. Call once per animation frame. */
	now(): number {
		const exact = exactMediaTime();
		if (exact !== undefined) {
			this.lastOut = exact;
			return exact;
		}
		const raw = PlayState.currentTime;
		const at = performance.now();
		const playing = PlayState.playing;

		if (raw !== this.lastRaw) {
			this.lastRaw = raw;
			this.lastRawAt = at;
		}

		let t = raw;
		if (playing) t += Math.min(PlaybackClock.MAX_EXTRAPOLATE, (at - this.lastRawAt) / 1000);

		// Never step backwards by a tiny amount (extrapolation overshoot); allow real seeks.
		if (playing && t < this.lastOut && this.lastOut - t < PlaybackClock.SEEK_THRESHOLD) t = this.lastOut;
		this.lastOut = t;
		return t;
	}

	reset() {
		this.lastRaw = -1;
		this.lastOut = 0;
	}
}
