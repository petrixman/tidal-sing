import type { LunaUnload } from "@luna/core";

import { FFT_SIZE, loadCenterRemover } from "./centerWorklet";
import type { StemPlayer } from "./stemPlayer";

/**
 * Real-time vocal reduction. Routes TIDAL's track <video> elements through a spectral
 * center-channel remover (see centerWorklet.ts).
 *
 * A media element can only ever get one MediaElementAudioSourceNode, so the context, the
 * per-element sources and a shared input bus live on window and survive plugin reloads.
 */
type Shared = {
	ctx: AudioContext;
	sources: WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>;
	bus: GainNode;
	/** The active reducer node, for inspection from devtools. */
	node?: AudioWorkletNode;
	/** The active reducer, for inspection from devtools. */
	reducer?: unknown;
};
const KEY = "__tidalSingAudio";
const shared = (): Shared => {
	const w = window as unknown as Record<string, Shared | undefined>;
	if (w[KEY]) return w[KEY];
	const ctx = new AudioContext({ latencyHint: "interactive" });
	const bus = ctx.createGain();
	// Upmix mono sources so the right channel isn't silent
	bus.channelCount = 2;
	bus.channelCountMode = "explicit";
	bus.channelInterpretation = "speakers";
	bus.connect(ctx.destination);
	return (w[KEY] = { ctx, sources: new WeakMap(), bus });
};

/** TIDAL's track players are the class-less <video> elements Shaka plays into. */
const trackElements = () => [...document.querySelectorAll("video")].filter((v) => v.className === "");

export class VocalReducer {
	private readonly s = shared();
	private node?: AudioWorkletNode;
	private ready?: Promise<AudioWorkletNode>;
	private scan?: ReturnType<typeof setInterval>;
	private enabled = false;
	private level = 1;
	private stems?: StemPlayer;
	/** TIDAL's volume, applied to the stems (TIDAL's own audio already has it applied). */
	private readonly listenGain: GainNode;

	/** What the listener hears: the song after vocal reduction (stereo). Connect recorders here. */
	readonly songTap: GainNode;
	/** The isolated center channel, mostly the lead vocal (mono). Used as the pitch reference. */
	readonly vocalTap: GainNode;
	/** The song with its vocals fully removed (stereo), whatever the vocal level. Recordings use this. */
	readonly instrumentalTap: GainNode;

	constructor(unloads: Set<LunaUnload>) {
		this.songTap = new GainNode(this.s.ctx);
		this.vocalTap = new GainNode(this.s.ctx, { channelCount: 1, channelCountMode: "explicit" });
		this.instrumentalTap = new GainNode(this.s.ctx);
		this.listenGain = new GainNode(this.s.ctx);
		this.listenGain.connect(this.s.ctx.destination);
		unloads.add(() => this.dispose());
	}

	get ctx() {
		return this.s.ctx;
	}

	get isEnabled() {
		return this.enabled;
	}

	/** Extra delay the reducer adds to the audio, in seconds. */
	get latency() {
		return this.enabled && !this.stems ? FFT_SIZE / this.s.ctx.sampleRate : 0;
	}

	/** Whether AI-separated stems are playing instead of the center remover. */
	get usingStems() {
		return !!this.stems;
	}

	/** 0 = vocals removed, 1 = original mix. */
	setLevel(level: number) {
		this.level = Math.min(1, Math.max(0, level));
		this.post();
		this.stems?.setVocalLevel(this.level);
	}

	/**
	 * Follow TIDAL's volume slider for the stems. TIDAL applies its volume on the <video>
	 * element, which the stems bypass. @param volume 0..1
	 */
	setListeningVolume(volume: number) {
		if (Math.abs(this.listenGain.gain.value - volume) > 0.001) this.listenGain.gain.setTargetAtTime(volume, this.s.ctx.currentTime, 0.03);
	}

	/**
	 * Play separated stems instead of TIDAL's audio (which stays routed to us, muted), or pass
	 * undefined to go back to the center remover. Only while enabled.
	 */
	useStems(player: StemPlayer | undefined) {
		if (player === this.stems) return;
		const { ctx } = this.s;
		if (this.stems) {
			this.stems.output.disconnect();
			this.stems.vocalOut.disconnect();
			this.stems.instOut.disconnect();
		}
		this.stems = player;
		if (player) {
			this.node?.disconnect();
			player.setVocalLevel(this.level);
			player.output.connect(this.listenGain);
			player.output.connect(this.songTap);
			player.vocalOut.connect(this.vocalTap);
			player.instOut.connect(this.instrumentalTap);
		} else if (this.node) {
			this.node.disconnect();
			this.connectTaps(this.node);
			if (this.enabled) this.node.connect(ctx.destination, 0);
		}
	}

	/** Route the track players through the reducer. Only call while TIDAL uses the web player. */
	async enable() {
		if (this.enabled) return;
		this.enabled = true;
		const node = await this.load();
		if (!this.enabled) return;
		const { ctx, bus } = this.s;
		bus.disconnect();
		bus.connect(node);
		node.connect(ctx.destination, 0);
		this.s.node = node;
		this.s.reducer = this;
		this.attach();
		this.scan = setInterval(() => this.attach(), 1000);
	}

	/** Pass audio straight through again. */
	disable() {
		if (!this.enabled) return;
		this.useStems(undefined);
		this.enabled = false;
		clearInterval(this.scan);
		const { ctx, bus } = this.s;
		bus.disconnect();
		this.node?.disconnect(ctx.destination);
		bus.connect(ctx.destination);
	}

	private load() {
		return (this.ready ??= loadCenterRemover(this.s.ctx).then((name) => {
			this.node = new AudioWorkletNode(this.s.ctx, name, {
				numberOfInputs: 1,
				numberOfOutputs: 3,
				outputChannelCount: [2, 1, 2],
				channelCount: 2,
				channelCountMode: "explicit",
				channelInterpretation: "speakers",
			});
			this.connectTaps(this.node);
			this.post();
			return this.node;
		}));
	}

	private connectTaps(node: AudioWorkletNode) {
		node.connect(this.songTap, 0);
		node.connect(this.vocalTap, 1);
		node.connect(this.instrumentalTap, 2);
	}

	private post() {
		this.node?.port.postMessage({ amount: 1 - this.level });
	}

	/** Hook up any track <video> that isn't routed through the shared bus yet (Shaka swaps elements between tracks). */
	private attach() {
		const { ctx, sources, bus } = this.s;
		if (ctx.state === "suspended") ctx.resume().catch(() => {});
		for (const el of trackElements()) {
			if (sources.has(el)) continue;
			try {
				const src = ctx.createMediaElementSource(el);
				src.connect(bus);
				sources.set(el, src);
			} catch {
				// Already captured by something else; leave it alone
			}
		}
	}

	private dispose() {
		this.disable();
		this.node?.disconnect();
		this.songTap.disconnect();
		this.vocalTap.disconnect();
		this.instrumentalTap.disconnect();
		this.listenGain.disconnect();
		this.node?.port.close();
		this.node = undefined;
		this.ready = undefined;
		if (this.s.reducer === this) this.s.reducer = undefined;
	}
}
