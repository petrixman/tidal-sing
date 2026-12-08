/** Microphone input: raw (no echo cancellation or AGC) so pitch and recordings stay clean. */
export class Mic {
	private stream?: MediaStream;
	private source?: MediaStreamAudioSourceNode;
	private monitorGain: GainNode;
	/** Mono mic signal. Connect analysers and recorders here. */
	readonly output: GainNode;

	constructor(private readonly ctx: AudioContext) {
		this.output = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
		this.monitorGain = new GainNode(ctx, { gain: 0 });
		this.output.connect(this.monitorGain).connect(ctx.destination);
	}

	get isOn() {
		return !!this.stream;
	}

	/** Input latency reported by the device, in seconds. */
	get latency(): number {
		const settings = this.stream?.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
		return settings?.latency ?? 0.01;
	}

	async start() {
		if (this.stream) return;
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
		});
		if (this.ctx.state === "suspended") await this.ctx.resume();
		this.stream = stream;
		this.source = this.ctx.createMediaStreamSource(stream);
		this.source.connect(this.output);
	}

	stop() {
		this.source?.disconnect();
		this.source = undefined;
		this.stream?.getTracks().forEach((t) => t.stop());
		this.stream = undefined;
	}

	/** Hear yourself through the speakers/headphones, 0..1. */
	setMonitor(volume: number) {
		this.monitorGain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.03);
	}

	dispose() {
		this.stop();
		this.output.disconnect();
		this.monitorGain.disconnect();
	}
}
