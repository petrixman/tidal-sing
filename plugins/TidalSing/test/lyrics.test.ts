import assert from "node:assert/strict";
import { test } from "node:test";

import { findActiveLine, wordProgress } from "../src/lyrics/activeLine";
import { parseLrc, parsePlain } from "../src/lyrics/lrc";
import { estimateWords, syllables } from "../src/lyrics/wordTiming";

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("parseLrc: basic lines, sorted, end = next start", () => {
	const lines = parseLrc("[00:05.00]second\n[00:01.50]first\n[ti:Song]\n", { estimate: false });
	assert.equal(lines.length, 2);
	assert.equal(lines[0].text, "first");
	close(lines[0].start, 1.5);
	close(lines[0].end, 5);
	assert.equal(lines[1].text, "second");
	close(lines[1].end, 10); // last line: +5s default
});

test("parseLrc: last line ends at track duration", () => {
	const lines = parseLrc("[00:01.00]a\n[00:10.00]b", { estimate: false, duration: 30 });
	close(lines[1].end, 30);
});

test("parseLrc: millisecond and two-digit fractions, mm:ss without fraction", () => {
	const lines = parseLrc("[01:02.345]a\n[01:03.5]b\n[01:04]c", { estimate: false });
	close(lines[0].start, 62.345);
	close(lines[1].start, 63.5);
	close(lines[2].start, 64);
});

test("parseLrc: repeated tags on one line", () => {
	const lines = parseLrc("[00:01.00][00:20.00]chorus\n[00:10.00]verse", { estimate: false });
	assert.deepEqual(
		lines.map((l) => [l.start, l.text]),
		[
			[1, "chorus"],
			[10, "verse"],
			[20, "chorus"],
		],
	);
});

test("parseLrc: offset tag shifts lines earlier for positive values", () => {
	const lines = parseLrc("[offset:+500]\n[00:02.00]a", { estimate: false });
	close(lines[0].start, 1.5);
});

test("parseLrc: enhanced LRC word tags", () => {
	const lines = parseLrc("[00:01.00]<00:01.00>Hello <00:01.60>big <00:02.00>world<00:03.00>\n[00:05.00]next");
	const l = lines[0];
	assert.equal(l.estimated, false);
	assert.equal(l.text, "Hello big world");
	assert.deepEqual(
		l.words.map((w) => [w.text, w.start, w.end]),
		[
			["Hello", 1, 1.6],
			["big", 1.6, 2],
			["world", 2, 3],
		],
	);
});

test("parseLrc: estimates words when there are no word tags", () => {
	const [l] = parseLrc("[00:00.00]one two\n[00:02.00]x");
	assert.equal(l.estimated, true);
	assert.equal(l.words.length, 2);
	close(l.words[0].start, 0);
	assert.ok(l.words[1].end <= 2 + 1e-9);
});

test("parseLrc: blank lines are kept as breaks with no words", () => {
	const lines = parseLrc("[00:01.00]a\n[00:03.00]\n[00:05.00]b");
	assert.equal(lines[1].text, "");
	assert.equal(lines[1].words.length, 0);
});

test("parsePlain", () => {
	const lines = parsePlain("a\r\nb\n\nc");
	assert.deepEqual(
		lines.map((l) => l.text),
		["a", "b", "", "c"],
	);
});

test("syllables", () => {
	assert.equal(syllables("hello"), 2);
	assert.equal(syllables("the"), 1);
	assert.equal(syllables("make"), 1);
	assert.equal(syllables("beautiful"), 3);
	assert.equal(syllables("I'm"), 1);
	assert.equal(syllables("..."), 1);
	assert.equal(syllables("こんにちは"), 5);
});

test("estimateWords: weighted by syllables, contiguous, within line", () => {
	const w = estimateWords("hello the", 10, 11.5);
	assert.equal(w.length, 2);
	close(w[0].start, 10);
	close(w[0].end, w[1].start);
	// hello = 2 syllables, the = 1 → 2:1 split of 1.35s (3 * 0.45 cap)
	close(w[0].end - w[0].start, 0.9);
	close(w[1].end - w[1].start, 0.45);
});

test("estimateWords: long instrumental gap is not stretched into the words", () => {
	const w = estimateWords("hi", 0, 30);
	assert.ok(w[0].end < 1);
});

test("estimateWords: empty text", () => {
	assert.deepEqual(estimateWords("   ", 0, 1), []);
});

test("findActiveLine: binary search", () => {
	const lines = parseLrc("[00:01.00]a\n[00:02.00]b\n[00:04.00]c", { estimate: false });
	assert.equal(findActiveLine(lines, 0), -1);
	assert.equal(findActiveLine(lines, 1), 0);
	assert.equal(findActiveLine(lines, 3.99), 1);
	assert.equal(findActiveLine(lines, 100), 2);
	assert.equal(findActiveLine([], 5), -1);
});

test("wordProgress", () => {
	const w = { start: 1, end: 3, text: "x" };
	assert.equal(wordProgress(w, 0), 0);
	assert.equal(wordProgress(w, 2), 0.5);
	assert.equal(wordProgress(w, 5), 1);
});
