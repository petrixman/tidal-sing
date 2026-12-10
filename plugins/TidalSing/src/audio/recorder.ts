/** Song level in the recording at full TIDAL volume, leaving headroom for the vocal. */
const SONG_LEVEL = 0.7;
/** Makeup gain after the vocal compressor. */
const MIC_MAKEUP = 2.2;

/**
 * Records your performance: the song with its vocals removed, mixed with your mic. The original
 * vocals stay out whatever vocal level you sing along with, so only your voice is on the take.
 * The song is delayed by the round-trip latency so your voice lands on the beat it was sung to.
 */
export class Recorder {
	private dest: MediaStreamAudioDestinationNode;
	private songDelay: DelayNode;
	private songGain: GainNode;
	private micGain: GainNode;
	private nodes: AudioNode[] = [];
	private recorder?: MediaRecorder;
	private chunks: Blob[] = [];
	private startedAt = 0;
	private pausedTotal = 0;
	private pausedAt = 0;

	constructor(
		private readonly ctx: AudioContext,
		song: AudioNode,
		mic: AudioNode,
	) {
		this.dest = ctx.createMediaStreamDestination();
		this.dest.channelCount = 2;
		const track = <T extends AudioNode>(n: T) => (this.nodes.push(n), n);

		// Safety limiter on the final mix so boosts never clip
		const limiter = track(new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.1 }));
		limiter.connect(this.dest);

		this.songDelay = track(new DelayNode(ctx, { maxDelayTime: 1 }));
		this.songGain = track(new GainNode(ctx, { gain: SONG_LEVEL }));
		song.connect(this.songDelay).connect(this.songGain).connect(limiter);

		// Vocal chain: clean up a raw mic so it sits on top of the beat
		const chain: AudioNode[] = [
			new BiquadFilterNode(ctx, { type: "highpass", frequency: 90, Q: Math.SQRT1_2 }), // rumble, handling noise
			new BiquadFilterNode(ctx, { type: "peaking", frequency: 320, Q: 1, gain: -3 }), // boxiness / proximity boom
			new BiquadFilterNode(ctx, { type: "peaking", frequency: 4000, Q: 0.8, gain: 5 }), // presence, intelligibility
			new BiquadFilterNode(ctx, { type: "highshelf", frequency: 10000, gain: 3 }), // air
			new DynamicsCompressorNode(ctx, { threshold: -26, knee: 10, ratio: 4, attack: 0.004, release: 0.18 }),
		];
		this.micGain = track(new GainNode(ctx, { gain: MIC_MAKEUP }));
		let node: AudioNode = mic;
		for (const n of chain) node = node.connect(track(n));
		node.connect(this.micGain).connect(limiter);
	}

	/**
	 * TIDAL applies its volume slider on the <video> element, before Web Audio sees the song.
	 * Undo it for the recording so the song's level doesn't depend on how loud you listen.
	 * @param volume TIDAL volume 0..1
	 */
	setListeningVolume(volume: number) {
		const gain = SONG_LEVEL / Math.max(0.05, volume);
		if (Math.abs(this.songGain.gain.value - gain) > 0.001) this.songGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
	}

	get state() {
		return this.recorder?.state ?? "inactive";
	}

	/** Seconds recorded so far, excluding pauses. */
	get elapsed() {
		if (!this.recorder || this.recorder.state === "inactive") return 0;
		const now = performance.now();
		const paused = this.pausedTotal + (this.recorder.state === "paused" ? now - this.pausedAt : 0);
		return (now - this.startedAt - paused) / 1000;
	}

	/** @param latency output + input latency in seconds */
	start(latency: number) {
		if (this.recorder && this.recorder.state !== "inactive") return;
		this.songDelay.delayTime.value = Math.min(0.9, Math.max(0, latency));
		this.chunks = [];
		this.recorder = new MediaRecorder(this.dest.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 256000 });
		this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
		this.recorder.start(1000);
		this.startedAt = performance.now();
		this.pausedTotal = 0;
	}

	pause() {
		if (this.recorder?.state !== "recording") return;
		this.recorder.pause();
		this.pausedAt = performance.now();
	}

	resume() {
		if (this.recorder?.state !== "paused") return;
		this.recorder.resume();
		this.pausedTotal += performance.now() - this.pausedAt;
	}

	/** Stop and return the recording, or undefined if nothing was recorded. */
	stop(): Promise<Blob | undefined> {
		const rec = this.recorder;
		if (!rec || rec.state === "inactive") return Promise.resolve(undefined);
		return new Promise((resolve) => {
			rec.onstop = () => {
				const blob = new Blob(this.chunks, { type: "audio/webm" });
				this.chunks = [];
				resolve(blob.size ? blob : undefined);
			};
			rec.stop();
		});
	}

	dispose() {
		if (this.recorder?.state !== "inactive") this.recorder?.stop();
		for (const n of this.nodes) n.disconnect();
	}
}

/** Decode a recording, normalize its peak to -1 dBFS and encode it as 16-bit PCM WAV. */
export async function toWav(blob: Blob, ctx: BaseAudioContext): Promise<Blob> {
	const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
	normalize(audio, 10 ** (-1 / 20));
	return encodeWav(audio);
}

/** Scale all channels so the loudest sample hits `target` (never boosts more than +20 dB). */
export function normalize(audio: AudioBuffer, target: number) {
	let peak = 0;
	for (let c = 0; c < audio.numberOfChannels; c++) for (const x of audio.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
	if (peak === 0) return;
	const gain = Math.min(10, target / peak);
	for (let c = 0; c < audio.numberOfChannels; c++) {
		const d = audio.getChannelData(c);
		for (let i = 0; i < d.length; i++) d[i] *= gain;
	}
}

export function encodeWav(audio: AudioBuffer): Blob {
	const channels = Math.min(2, audio.numberOfChannels);
	const frames = audio.length;
	const bytes = 44 + frames * channels * 2;
	const view = new DataView(new ArrayBuffer(bytes));
	const str = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
	str(0, "RIFF");
	view.setUint32(4, bytes - 8, true);
	str(8, "WAVE");
	str(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels, true);
	view.setUint32(24, audio.sampleRate, true);
	view.setUint32(28, audio.sampleRate * channels * 2, true);
	view.setUint16(32, channels * 2, true);
	view.setUint16(34, 16, true);
	str(36, "data");
	view.setUint32(40, frames * channels * 2, true);
	const data = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
	let o = 44;
	for (let i = 0; i < frames; i++) {
		for (let c = 0; c < channels; c++) {
			const x = Math.max(-1, Math.min(1, data[c][i]));
			view.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
			o += 2;
		}
	}
	return new Blob([view.buffer], { type: "audio/wav" });
}

/** Save a blob through a download (TIDAL shows its save dialog / downloads folder). */
export function saveBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 40_000);
}

export const safeFilename = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "recording";
