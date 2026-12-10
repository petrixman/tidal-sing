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
	/** The instrumental stem alone, whatever the vocal level, for recordings. */
	readonly instOut: GainNode;
	private readonly vocalGain: GainNode;
	private readonly instGain: GainNode;
	/** The playing sources, each with its own fade so a re-seek can cross-fade cleanly. */
	private sources: { src: AudioBufferSourceNode; fade: GainNode }[] = [];
	/** Position (s) at ctx time `anchorCtx`, advancing at `rate`. */
	private anchorPos = 0;
	private anchorCtx = 0;
	private rate = 1;
	private running = false;

	constructor(
		private readonly ctx: AudioContext,
		private readonly stems: Stems,
	) {
		this.output = new GainNode(ctx);
		this.instGain = new GainNode(ctx);
		this.vocalGain = new GainNode(ctx, { gain: 0 });
		this.vocalOut = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
		this.instOut = new GainNode(ctx);
		this.instGain.connect(this.output);
		this.instGain.connect(this.instOut);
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
		const play = (buffer: AudioBuffer, ...to: AudioNode[]) => {
			const src = new AudioBufferSourceNode(this.ctx, { buffer });
			const fade = new GainNode(this.ctx, { gain: 0 });
			src.connect(fade);
			for (const node of to) fade.connect(node);
			fade.gain.setValueAtTime(0, t);
			fade.gain.linearRampToValueAtTime(1, t + FADE_S);
			src.start(t, Math.max(0, at));
			this.sources.push({ src, fade });
		};
		play(this.stems.instrumental, this.instGain);
		play(this.stems.vocals, this.vocalGain, this.vocalOut);
		this.anchorPos = at;
		this.anchorCtx = t;
		this.rate = 1;
		this.running = true;
	}

	/** Fade out and stop what's playing. New sources can start right away; the two don't overlap in level. */
	private stopSources() {
		const t = this.ctx.currentTime;
		for (const { src, fade } of this.sources) {
			fade.gain.cancelScheduledValues(t);
			fade.gain.setValueAtTime(fade.gain.value, t);
			fade.gain.linearRampToValueAtTime(0, t + FADE_S);
			try {
				src.stop(t + FADE_S);
			} catch {
				// already stopped
			}
			src.onended = () => fade.disconnect();
		}
		this.sources = [];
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
			for (const { src } of this.sources) src.playbackRate.setValueAtTime(rate, this.ctx.currentTime);
		}
	}

	dispose() {
		this.stopSources();
		this.output.disconnect();
		this.vocalOut.disconnect();
		this.instOut.disconnect();
		this.instGain.disconnect();
		this.vocalGain.disconnect();
	}
}
