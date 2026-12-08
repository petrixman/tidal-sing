import { centsOff } from "./audio/pitch";

/** One analysis tick (~30 per second) while a lyric line is active. */
export type Tick = {
	/** Index of the active lyric line, or -1 between lines. */
	line: number;
	/** Reference vocal (the song's isolated center channel). hz = 0 when unpitched. */
	refHz: number;
	refRms: number;
	/** The singer. hz = 0 when unpitched or silent. */
	micHz: number;
	micRms: number;
};

export type Rating = "Perfect" | "Great" | "Good" | "Miss";
export type LineResult = { line: number; score: number; rating: Rating };

/** Within this many cents counts as fully on pitch; zero credit at FULL_MISS_CENTS. */
const ON_PITCH_CENTS = 50;
const FULL_MISS_CENTS = 250;
/** Mic level that counts as "singing" for unpitched (rapped/spoken) parts. */
const MIC_ACTIVE_RMS = 0.015;
/** Reference counts as active above this fraction of its recent peak level. */
const REF_ACTIVE_RATIO = 0.2;
/** Lines with fewer scorable ticks than this aren't rated. */
const MIN_TICKS = 6;

export const rate = (score: number): Rating => (score >= 0.8 ? "Perfect" : score >= 0.6 ? "Great" : score >= 0.35 ? "Good" : "Miss");

export const grade = (total: number) => (total >= 90 ? "S" : total >= 80 ? "A" : total >= 65 ? "B" : total >= 50 ? "C" : "D");

/** Credit for one tick in [0, 1], or undefined if the song has no vocal here to compare with. */
export function tickCredit(t: Pick<Tick, "refHz" | "micHz" | "micRms">, refActive: boolean): number | undefined {
	if (!refActive) return undefined;
	if (t.refHz > 0) {
		// Sung part: compare pitch, octave-independent
		if (t.micHz <= 0) return 0;
		const off = centsOff(t.micHz, t.refHz);
		if (off <= ON_PITCH_CENTS) return 1;
		return Math.max(0, 1 - (off - ON_PITCH_CENTS) / (FULL_MISS_CENTS - ON_PITCH_CENTS));
	}
	// Rapped or spoken part: reward delivering while the artist does
	return t.micRms >= MIC_ACTIVE_RMS ? 1 : 0;
}

export class Scorer {
	private refPeak = 0;
	private line = -1;
	private credit = 0;
	private ticks = 0;
	private results: LineResult[] = [];

	/** Add a tick. Returns the result of the previous line when the active line changes. */
	add(t: Tick): LineResult | undefined {
		let finished: LineResult | undefined;
		if (t.line !== this.line) {
			finished = this.finishLine();
			this.line = t.line;
		}
		this.refPeak = Math.max(t.refRms, this.refPeak * 0.998);
		if (t.line < 0) return finished;
		const credit = tickCredit(t, t.refRms > 0 && t.refRms >= this.refPeak * REF_ACTIVE_RATIO);
		if (credit !== undefined) {
			this.credit += credit;
			this.ticks++;
		}
		return finished;
	}

	/** Close the current line (call on song end). */
	finishLine(): LineResult | undefined {
		const line = this.line;
		const ticks = this.ticks;
		const score = ticks ? this.credit / ticks : 0;
		this.credit = 0;
		this.ticks = 0;
		if (line < 0 || ticks < MIN_TICKS) return undefined;
		const result: LineResult = { line, score, rating: rate(score) };
		this.results.push(result);
		return result;
	}

	/** Live score of the line in progress, if it has enough data. */
	get current(): number | undefined {
		return this.ticks >= MIN_TICKS ? this.credit / this.ticks : undefined;
	}

	get lines(): readonly LineResult[] {
		return this.results;
	}

	/** Overall score 0–100: the average line score. */
	get total(): number {
		if (!this.results.length) return 0;
		return Math.round((100 * this.results.reduce((s, r) => s + r.score, 0)) / this.results.length);
	}

	reset() {
		this.refPeak = 0;
		this.line = -1;
		this.credit = 0;
		this.ticks = 0;
		this.results = [];
	}
}
