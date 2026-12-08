/**
 * Records your performance: the song as you heard it (after vocal reduction) mixed with your mic.
 * The song is delayed by the round-trip latency so your voice lands on the beat it was sung to.
 */
export class Recorder {
	private dest: MediaStreamAudioDestinationNode;
	private songDelay: DelayNode;
	private songGain: GainNode;
	private micGain: GainNode;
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
		this.songDelay = new DelayNode(ctx, { maxDelayTime: 1 });
		this.songGain = new GainNode(ctx, { gain: 0.9 });
		this.micGain = new GainNode(ctx, { gain: 1.0 });
		song.connect(this.songDelay).connect(this.songGain).connect(this.dest);
		mic.connect(this.micGain).connect(this.dest);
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
		this.songDelay.disconnect();
		this.songGain.disconnect();
		this.micGain.disconnect();
	}
}

/** Decode a recording and encode it as 16-bit PCM WAV, which plays everywhere. */
export async function toWav(blob: Blob, ctx: BaseAudioContext): Promise<Blob> {
	const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
	return encodeWav(audio);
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
