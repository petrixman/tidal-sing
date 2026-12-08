/** Pitch detection (YIN) and pitch math. Pure functions, no Web Audio, so they're unit-testable. */

export type Pitch = { hz: number; clarity: number };

export type YinOptions = {
	minHz?: number;
	maxHz?: number;
	/** YIN absolute threshold. Lower = stricter. */
	threshold?: number;
	/** Ignore frames quieter than this RMS. */
	minRms?: number;
};

/**
 * YIN fundamental frequency estimator (de Cheveigné & Kawahara, 2002).
 * Returns hz = 0 when the frame is unvoiced or too quiet. Clarity is 1 - d'(tau), in [0, 1].
 */
export function yin(buf: Float32Array, sampleRate: number, { minHz = 70, maxHz = 1100, threshold = 0.15, minRms = 0.01 }: YinOptions = {}): Pitch {
	const n = buf.length;
	let sum = 0;
	for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
	if (Math.sqrt(sum / n) < minRms) return { hz: 0, clarity: 0 };

	const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
	const tauMax = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minHz));
	const w = n - tauMax;
	if (w <= 0 || tauMax <= tauMin) return { hz: 0, clarity: 0 };

	// Difference function and its cumulative mean normalized form
	const d = new Float32Array(tauMax + 1);
	for (let tau = 1; tau <= tauMax; tau++) {
		let s = 0;
		for (let i = 0; i < w; i++) {
			const x = buf[i] - buf[i + tau];
			s += x * x;
		}
		d[tau] = s;
	}
	const cmnd = new Float32Array(tauMax + 1);
	cmnd[0] = 1;
	let running = 0;
	for (let tau = 1; tau <= tauMax; tau++) {
		running += d[tau];
		cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
	}

	// First dip under the threshold, then walk to its local minimum
	let tau = -1;
	for (let t = tauMin; t <= tauMax; t++) {
		if (cmnd[t] < threshold) {
			while (t + 1 <= tauMax && cmnd[t + 1] < cmnd[t]) t++;
			tau = t;
			break;
		}
	}
	if (tau < 0) return { hz: 0, clarity: 0 };

	// Parabolic interpolation for sub-sample accuracy
	let better = tau;
	if (tau > 1 && tau < tauMax) {
		const a = cmnd[tau - 1], b = cmnd[tau], c = cmnd[tau + 1];
		const denom = a + c - 2 * b;
		if (denom !== 0) better = tau + (a - c) / (2 * denom);
	}
	return { hz: sampleRate / better, clarity: Math.max(0, Math.min(1, 1 - cmnd[tau])) };
}

/** Frequency to MIDI note number (A4 = 440 Hz = 69). */
export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/**
 * Distance between two pitches in cents, ignoring octaves: singing an octave below the
 * original counts as on pitch. Result is in [0, 600].
 */
export function centsOff(sungHz: number, targetHz: number): number {
	const cents = 1200 * Math.log2(sungHz / targetHz);
	const folded = ((cents % 1200) + 1200) % 1200;
	return Math.min(folded, 1200 - folded);
}
