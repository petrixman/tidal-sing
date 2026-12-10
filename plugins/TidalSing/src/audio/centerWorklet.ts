/**
 * Spectral center-channel remover, run as an AudioWorklet.
 *
 * Short-time FFT (2048-point Hann, 75% overlap) of left and right. For each frequency bin we
 * estimate how much of the energy is "center": coherent between channels (same phase) and
 * balanced (same level). That part is subtracted from both channels, scaled by the reduction
 * amount. Panned and wide content (most instruments, reverb) is left untouched, and bins
 * outside the vocal range are skipped so the kick and bass survive.
 *
 * The body of `processorMain` is serialized into a Blob URL, so it must be fully self-contained.
 */

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
}

export const FFT_SIZE = 2048;

function processorMain(name: string, N: number) {
	const HOP = N / 4;
	const BINS = N / 2 + 1;
	// Hann analysis + Hann synthesis at 75% overlap sums to 1.5
	const NORM = 1 / 1.5;
	// Per-bin statistics smoothing across frames: lower reacts faster to the voice, higher is calmer
	const SMOOTH = 0.35;
	// Similarity where removal starts, and how wide the ramp to full removal is
	const THRESHOLD = 0.3;
	const RAMP = 0.5;

	const win = new Float32Array(N);
	for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

	// Radix-2 FFT tables
	const bits = Math.log2(N);
	const rev = new Uint32Array(N);
	for (let i = 0; i < N; i++) {
		let r = 0;
		for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
		rev[i] = r;
	}
	const cosT = new Float32Array(N / 2);
	const sinT = new Float32Array(N / 2);
	for (let i = 0; i < N / 2; i++) {
		cosT[i] = Math.cos((2 * Math.PI * i) / N);
		sinT[i] = Math.sin((2 * Math.PI * i) / N);
	}
	const fft = (re: Float32Array, im: Float32Array, inverse: boolean) => {
		for (let i = 0; i < N; i++) {
			const j = rev[i];
			if (j > i) {
				let t = re[i];
				re[i] = re[j];
				re[j] = t;
				t = im[i];
				im[i] = im[j];
				im[j] = t;
			}
		}
		const sign = inverse ? 1 : -1;
		for (let size = 2; size <= N; size <<= 1) {
			const half = size >> 1;
			const step = N / size;
			for (let start = 0; start < N; start += size) {
				for (let k = 0; k < half; k++) {
					const wr = cosT[k * step];
					const wi = sign * sinT[k * step];
					const a = start + k;
					const b = a + half;
					const xr = re[b] * wr - im[b] * wi;
					const xi = re[b] * wi + im[b] * wr;
					re[b] = re[a] - xr;
					im[b] = im[a] - xi;
					re[a] += xr;
					im[a] += xi;
				}
			}
		}
	};

	class CenterRemover extends AudioWorkletProcessor {
		private inL = new Float32Array(N);
		private inR = new Float32Array(N);
		private outL = new Float32Array(N);
		private outR = new Float32Array(N);
		private outC = new Float32Array(N);
		private outIL = new Float32Array(N);
		private outIR = new Float32Array(N);
		private pos = 0;
		private reL = new Float32Array(N);
		private imL = new Float32Array(N);
		private reR = new Float32Array(N);
		private imR = new Float32Array(N);
		private reC = new Float32Array(N);
		private imC = new Float32Array(N);
		private sLL = new Float32Array(BINS);
		private sRR = new Float32Array(BINS);
		private sLRr = new Float32Array(BINS);
		private band = new Float32Array(BINS);
		private amount = 0;
		private target = 0;

		constructor() {
			super();
			// Leave the low end alone (bass and kick are mixed center too)
			this.setBand(120, 14000);
			this.port.onmessage = (e: MessageEvent) => {
				const d = e.data as { amount?: number; low?: number; high?: number };
				if (d.amount !== undefined) this.target = Math.min(1, Math.max(0, d.amount));
				if (d.low !== undefined && d.high !== undefined) this.setBand(d.low, d.high);
			};
		}

		/** Soft band weights: full effect between low and high, half-octave ramps outside. */
		private setBand(low: number, high: number) {
			for (let k = 0; k < BINS; k++) {
				const f = (k * sampleRate) / N;
				let w = 1;
				if (f < low) w = Math.max(0, 1 - Math.log2(low / Math.max(f, 1)) * 2);
				else if (f > high) w = Math.max(0, 1 - Math.log2(f / high) * 2);
				this.band[k] = w;
			}
		}

		/**
		 * Output 0: the song with the center reduced by `amount` (stereo).
		 * Output 1: the isolated center itself (mono), always full strength. It's mostly the lead
		 * vocal, used as the pitch reference for scoring.
		 * Output 2: the song with the center fully removed (stereo), whatever `amount` is. For
		 * recordings, which should carry only the singer's voice.
		 */
		process(inputs: Float32Array[][], outputs: Float32Array[][]) {
			const input = inputs[0];
			const L = input[0];
			const R = input[1] ?? input[0];
			const oL = outputs[0][0];
			const oR = outputs[0][1] ?? oL;
			const oC = outputs[1]?.[0];
			const oIL = outputs[2]?.[0];
			const oIR = outputs[2]?.[1] ?? oIL;
			const frames = oL.length;
			for (let i = 0; i < frames; i++) {
				const p = this.pos;
				this.inL[p] = L ? L[i] : 0;
				this.inR[p] = R ? R[i] : 0;
				oL[i] = this.outL[p];
				oR[i] = this.outR[p];
				if (oC) oC[i] = this.outC[p];
				if (oIL) oIL[i] = this.outIL[p];
				if (oIR && oIR !== oIL) oIR[i] = this.outIR[p];
				this.outL[p] = 0;
				this.outR[p] = 0;
				this.outC[p] = 0;
				this.outIL[p] = 0;
				this.outIR[p] = 0;
				this.pos = (p + 1) % N;
				if (this.pos % HOP === 0) this.frame();
			}
			return true;
		}

		/** One STFT frame over the last N input samples; overlap-adds N output samples. */
		private frame() {
			const { reL, imL, reR, imR, reC, imC, sLL, sRR, sLRr, band } = this;
			const start = this.pos; // oldest sample in the ring
			for (let i = 0; i < N; i++) {
				const j = (start + i) % N;
				reL[i] = this.inL[j] * win[i];
				reR[i] = this.inR[j] * win[i];
				imL[i] = 0;
				imR[i] = 0;
			}
			// Ease the amount per frame so slider moves don't click
			this.amount += (this.target - this.amount) * 0.25;
			const amount = this.amount;

			fft(reL, imL, false);
			fft(reR, imR, false);
			reC.fill(0);
			imC.fill(0);
			for (let k = 0; k < BINS; k++) {
				const lr = reL[k], li = imL[k], rr = reR[k], ri = imR[k];
				const pLL = lr * lr + li * li;
				const pRR = rr * rr + ri * ri;
				const cross = lr * rr + li * ri; // Re(L·conj(R))
				sLL[k] = SMOOTH * sLL[k] + (1 - SMOOTH) * pLL;
				sRR[k] = SMOOTH * sRR[k] + (1 - SMOOTH) * pRR;
				sLRr[k] = SMOOTH * sLRr[k] + (1 - SMOOTH) * cross;
				if (band[k] === 0) continue;
				const denom = sLL[k] + sRR[k] + 1e-12;
				// 1 when both channels carry the same signal, 0 when uncorrelated/opposite or one-sided
				const similarity = (2 * sLRr[k]) / denom;
				let w = (similarity - THRESHOLD) / RAMP;
				w = w <= 0 ? 0 : w >= 1 ? 1 : w * w * (3 - 2 * w);
				const g = w * band[k];
				if (g === 0) continue;
				// Center estimate C = g·(L+R)/2, subtracted from both channels by `amount`
				const cr = 0.5 * (lr + rr) * g;
				const ci = 0.5 * (li + ri) * g;
				reC[k] = cr;
				imC[k] = ci;
				reL[k] = lr - amount * cr;
				imL[k] = li - amount * ci;
				reR[k] = rr - amount * cr;
				imR[k] = ri - amount * ci;
			}
			// Restore conjugate symmetry for the real inverse transforms
			for (let k = 1; k < N / 2; k++) {
				reL[N - k] = reL[k];
				imL[N - k] = -imL[k];
				reR[N - k] = reR[k];
				imR[N - k] = -imR[k];
				reC[N - k] = reC[k];
				imC[N - k] = -imC[k];
			}
			fft(reL, imL, true);
			fft(reR, imR, true);
			fft(reC, imC, true);
			const scale = NORM / N;
			// The transforms are linear: (L − amount·C) − (1 − amount)·C = L − C, the song without
			// its center at all, with no extra FFTs
			const rest = 1 - amount;
			for (let i = 0; i < N; i++) {
				const j = (start + i) % N;
				const ws = win[i] * scale;
				this.outL[j] += reL[i] * ws;
				this.outR[j] += reR[i] * ws;
				this.outC[j] += reC[i] * ws;
				this.outIL[j] += (reL[i] - rest * reC[i]) * ws;
				this.outIR[j] += (reR[i] - rest * reC[i]) * ws;
			}
		}
	}
	registerProcessor(name, CenterRemover);
}

/** Load the processor into a context under a fresh name (names can't be re-registered after a plugin reload). */
export async function loadCenterRemover(ctx: BaseAudioContext): Promise<string> {
	const name = `tidal-sing-center-${Math.random().toString(36).slice(2)}`;
	const src = `(${processorMain.toString()})(${JSON.stringify(name)}, ${FFT_SIZE});`;
	const url = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
	try {
		await ctx.audioWorklet.addModule(url);
	} finally {
		URL.revokeObjectURL(url);
	}
	return name;
}
