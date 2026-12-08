import type { Line, Word } from "./types";

/** Index of the last line whose start is <= t, or -1 before the first line. Binary search. */
export function findActiveLine(lines: readonly Line[], t: number): number {
	let lo = 0;
	let hi = lines.length - 1;
	let ans = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lines[mid].start <= t) {
			ans = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return ans;
}

/** Fill progress of a word at time t, from 0 (not reached) to 1 (sung). */
export function wordProgress(word: Word, t: number): number {
	if (t <= word.start) return 0;
	if (t >= word.end) return 1;
	return (t - word.start) / (word.end - word.start);
}
