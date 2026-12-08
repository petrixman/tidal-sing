import { PlayState } from "@luna/lib";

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
