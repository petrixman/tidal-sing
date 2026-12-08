import type { Stems } from "../stems/client";

/** Re-seek instead of nudging when we're this far off (seek, pause glitch, track reload). */
const HARD_RESYNC_S = 0.25;
/** Ignore drift smaller than this. */
const DEADBAND_S = 0.012;
/** Max playback-rate nudge used to absorb drift (0.4% ≈ 7 cents, inaudible). */
const MAX_NUDGE = 0.004;
const FADE_S = 0.012;

/**
 * Plays separated stems in lockstep with TIDAL's (muted) player. TIDAL keeps playing so its
 * controls, queue and clock still work; we follow its position and play our own audio.
 */
export class StemPlayer {
	readonly output: GainNode;
	/** The vocal stem at full level, for scoring. */
	readonly vocalOut: GainNode;
	private readonly vocalGain: GainNode;
	private readonly instGain: GainNode;
	private inst?: AudioBufferSourceNode;
	private voc?: AudioBufferSourceNode;
	/** Position (s) at ctx time `anchorCtx`, advancing at `rate`. */
	private anchorPos = 0;
	private anchorCtx = 0;
	private rate = 1;
	private running = false;

	constructor(
		private readonly ctx: AudioContext,
		private readonly stems: Stems,
	) {
		this.output = new GainNode(ctx, { gain: 0 });
		this.instGain = new GainNode(ctx);
		this.vocalGain = new GainNode(ctx, { gain: 0 });
		this.vocalOut = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
		this.instGain.connect(this.output);
		this.vocalGain.connect(this.output);
	}

	get duration() {
		return this.stems.instrumental.duration;
	}

	/** 0 = no vocals, 1 = original mix. */
	setVocalLevel(level: number) {
		this.vocalGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.03);
	}

	private position() {
		return this.anchorPos + (this.ctx.currentTime - this.anchorCtx) * this.rate;
	}

	private start(at: number) {
		this.stopSources();
		if (at >= this.duration) return;
		const t = this.ctx.currentTime;
		const make = (buffer: AudioBuffer) => {
			const src = new AudioBufferSourceNode(this.ctx, { buffer });
			src.start(t, Math.max(0, at));
			return src;
		};
		this.inst = make(this.stems.instrumental);
		this.voc = make(this.stems.vocals);
		this.inst.connect(this.instGain);
		this.voc.connect(this.vocalGain);
		this.voc.connect(this.vocalOut);
		this.anchorPos = at;
		this.anchorCtx = t;
		this.rate = 1;
		this.running = true;
		this.output.gain.cancelScheduledValues(t);
		this.output.gain.setValueAtTime(0, t);
		this.output.gain.linearRampToValueAtTime(1, t + FADE_S);
	}

	private stopSources() {
		const t = this.ctx.currentTime;
		for (const src of [this.inst, this.voc]) {
			if (!src) continue;
			try {
				src.stop(t + FADE_S);
			} catch {
				// already stopped
			}
		}
		if (this.inst || this.voc) {
			this.output.gain.cancelScheduledValues(t);
			this.output.gain.setValueAtTime(this.output.gain.value, t);
			this.output.gain.linearRampToValueAtTime(0, t + FADE_S);
		}
		this.inst = this.voc = undefined;
		this.running = false;
	}

	/**
	 * Follow TIDAL. Call often (every animation frame).
	 * @param time TIDAL's current playback position in seconds
	 * @param playing whether TIDAL is playing
	 */
	sync(time: number, playing: boolean) {
		if (!playing) {
			if (this.running) this.stopSources();
			return;
		}
		if (!this.running) return this.start(time);
		const drift = time - this.position();
		if (Math.abs(drift) > HARD_RESYNC_S) return this.start(time);
		// Absorb small drift by nudging the rate; re-anchor so position stays exact
		const pos = this.position();
		const nudge = Math.abs(drift) < DEADBAND_S ? 0 : Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, drift * 0.5));
		const rate = 1 + nudge;
		if (rate !== this.rate) {
			this.anchorPos = pos;
			this.anchorCtx = this.ctx.currentTime;
			this.rate = rate;
			for (const src of [this.inst, this.voc]) src?.playbackRate.setValueAtTime(rate, this.ctx.currentTime);
		}
	}

	dispose() {
		this.stopSources();
		this.output.disconnect();
		this.vocalOut.disconnect();
		this.instGain.disconnect();
		this.vocalGain.disconnect();
	}
}
