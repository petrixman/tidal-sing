import type { Line, Word } from "./types";
import { estimateWords } from "./wordTiming";

const LINE_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]/im;

const toSeconds = (m: string, s: string, frac?: string) => {
	const f = frac ? Number(frac) / 10 ** frac.length : 0;
	return Number(m) * 60 + Number(s) + f;
};

/** Default duration of the last line, which has no next line to end it. */
const LAST_LINE_SECONDS = 5;

export interface ParseOptions {
	/** Fill in word timings for lines that have none. Default true. */
	estimate?: boolean;
	/** Track duration in seconds, used to end the last line. */
	duration?: number;
}

/**
 * Parse LRC, including multiple time tags per line (`[00:01.00][00:30.00]chorus`),
 * enhanced LRC word tags (`[00:01.00] <00:01.00>Hello <00:01.50>world`) and `[offset:+/-ms]`.
 * Returns lines sorted by start time. Empty lines are kept as instrumental breaks.
 */
export function parseLrc(lrc: string, opts: ParseOptions = {}): Line[] {
	const estimate = opts.estimate ?? true;
	const offset = Number(OFFSET_TAG.exec(lrc)?.[1] ?? 0) / 1000;

	type Raw = { start: number; body: string };
	const raws: Raw[] = [];
	for (const rawLine of lrc.split(/\r?\n/)) {
		const starts: number[] = [];
		let lastIndex = 0;
		LINE_TAG.lastIndex = 0;
		let m: RegExpExecArray | null;
		// Only leading tags count as line tags
		while ((m = LINE_TAG.exec(rawLine)) && m.index === lastIndex) {
			starts.push(toSeconds(m[1], m[2], m[3]));
			lastIndex = LINE_TAG.lastIndex;
		}
		if (starts.length === 0) continue;
		const body = rawLine.slice(lastIndex);
		for (const start of starts) raws.push({ start: Math.max(0, start - offset), body });
	}
	raws.sort((a, b) => a.start - b.start);

	return raws.map((raw, i): Line => {
		const next = raws[i + 1]?.start;
		const end = next ?? (opts.duration && opts.duration > raw.start ? opts.duration : raw.start + LAST_LINE_SECONDS);

		const tagged = parseWordTags(raw.body, end, offset);
		if (tagged) {
			return { start: raw.start, end, text: tagged.map((w) => w.text).join(" "), words: tagged, estimated: false };
		}
		const text = raw.body.trim();
		return { start: raw.start, end, text, words: estimate ? estimateWords(text, raw.start, end) : [], estimated: estimate };
	});
}

/** Parse `<mm:ss.xx>word <mm:ss.xx>word` into words, or undefined when the body has no word tags. */
function parseWordTags(body: string, lineEnd: number, offset: number): Word[] | undefined {
	WORD_TAG.lastIndex = 0;
	const tags = [...body.matchAll(WORD_TAG)];
	if (tags.length === 0) return undefined;

	const words: Word[] = [];
	for (let i = 0; i < tags.length; i++) {
		const tag = tags[i];
		const textStart = tag.index! + tag[0].length;
		const textEnd = tags[i + 1]?.index ?? body.length;
		const text = body.slice(textStart, textEnd).trim();
		const start = Math.max(0, toSeconds(tag[1], tag[2], tag[3]) - offset);
		// A trailing tag with no text marks the end of the previous word
		if (!text) {
			if (words.length) words[words.length - 1].end = start;
			continue;
		}
		const nextTag = tags[i + 1];
		const end = nextTag ? Math.max(0, toSeconds(nextTag[1], nextTag[2], nextTag[3]) - offset) : lineEnd;
		words.push({ start, end, text });
	}
	return words.length ? words : undefined;
}

/** Plain (unsynced) lyrics become untimed lines. */
export function parsePlain(text: string): Line[] {
	return text
		.split(/\r?\n/)
		.map((t) => t.trim())
		.map((t) => ({ start: 0, end: 0, text: t, words: [], estimated: false }));
}
