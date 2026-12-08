import type { Word } from "./types";

/** Rough syllable count: vowel groups, with a silent trailing "e" removed. Minimum 1. */
export function syllables(word: string): number {
	const w = word.toLowerCase().replace(/[^\p{L}']/gu, "");
	if (!w) return 1;
	// Non-Latin scripts (CJK, etc.): treat each character as a syllable
	if (!/[a-z]/.test(w)) return Math.max(1, [...w].length);
	const trimmed = w.length > 2 ? w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, (m) => m[0]) : w;
	const groups = trimmed.match(/[aeiouy]+/g);
	return Math.max(1, groups?.length ?? 1);
}

/** Maximum time a single line may take to be "sung" when the next line is far away (instrumental gap). */
const MAX_SECONDS_PER_SYLLABLE = 0.45;
const MIN_LINE_SECONDS = 0.6;

/**
 * Spread a line's duration across its words, weighted by syllable count.
 * Long gaps after a line (instrumentals) are not stretched into the words:
 * the line is assumed to be sung at most MAX_SECONDS_PER_SYLLABLE per syllable.
 */
export function estimateWords(text: string, start: number, end: number): Word[] {
	const tokens = text.split(/(\s+)/).filter((t) => t.length > 0);
	const words = tokens.filter((t) => !/^\s+$/.test(t));
	if (words.length === 0) return [];

	const weights = words.map(syllables);
	const total = weights.reduce((a, b) => a + b, 0);
	const available = Math.max(MIN_LINE_SECONDS, end - start);
	const singing = Math.min(available, total * MAX_SECONDS_PER_SYLLABLE);

	const out: Word[] = [];
	let t = start;
	for (let i = 0; i < words.length; i++) {
		const d = (weights[i] / total) * singing;
		out.push({ start: t, end: t + d, text: words[i] });
		t += d;
	}
	return out;
}
