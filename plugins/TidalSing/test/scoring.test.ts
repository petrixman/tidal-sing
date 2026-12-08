import assert from "node:assert/strict";
import { test } from "node:test";

import { centsOff, hzToMidi, yin } from "../src/audio/pitch";
import { Scorer, grade, rate, tickCredit } from "../src/scoring";

const SR = 48000;
const tone = (hz: number, n = 2048, amp = 0.3, harmonics = [1]) => {
	const buf = new Float32Array(n);
	for (let i = 0; i < n; i++) for (const [k, h] of harmonics.entries()) buf[i] += (amp * h * Math.sin((2 * Math.PI * hz * (k + 1) * i) / SR)) / harmonics.length;
	return buf;
};

test("yin: detects pure tones across the vocal range", () => {
	for (const hz of [82.4, 110, 196, 261.6, 440, 880]) {
		const p = yin(tone(hz), SR);
		assert.ok(Math.abs(p.hz - hz) / hz < 0.01, `${hz} -> ${p.hz}`);
		assert.ok(p.clarity > 0.9);
	}
});

test("yin: finds the fundamental of a harmonic-rich voice-like tone", () => {
	const p = yin(tone(220, 2048, 0.3, [1, 0.8, 0.6, 0.4]), SR);
	assert.ok(Math.abs(p.hz - 220) < 2.5, String(p.hz));
});

test("yin: silence and noise are unvoiced", () => {
	assert.equal(yin(new Float32Array(2048), SR).hz, 0);
	const noise = new Float32Array(2048).map(() => Math.random() * 0.6 - 0.3);
	assert.equal(yin(noise, SR).hz, 0);
});

test("centsOff: octave-independent and symmetric", () => {
	assert.equal(Math.round(centsOff(440, 440)), 0);
	assert.equal(Math.round(centsOff(220, 440)), 0);
	assert.equal(Math.round(centsOff(880, 220)), 0);
	assert.equal(Math.round(centsOff(466.16, 440)), 100);
	assert.equal(Math.round(centsOff(415.3, 440)), 100);
	assert.equal(Math.round(centsOff(622.25, 440)), 600);
	assert.equal(Math.round(hzToMidi(440)), 69);
});

test("tickCredit: pitch for sung parts, activity for rapped parts", () => {
	assert.equal(tickCredit({ refHz: 440, micHz: 441, micRms: 0.1 }, true), 1);
	assert.equal(tickCredit({ refHz: 440, micHz: 220, micRms: 0.1 }, true), 1);
	assert.equal(tickCredit({ refHz: 440, micHz: 622.25, micRms: 0.1 }, true), 0);
	assert.equal(tickCredit({ refHz: 440, micHz: 0, micRms: 0 }, true), 0);
	assert.equal(tickCredit({ refHz: 0, micHz: 0, micRms: 0.05 }, true), 1);
	assert.equal(tickCredit({ refHz: 0, micHz: 0, micRms: 0.001 }, true), 0);
	assert.equal(tickCredit({ refHz: 440, micHz: 440, micRms: 0.1 }, false), undefined);
});

test("Scorer: rates lines when the active line changes and averages a total", () => {
	const s = new Scorer();
	const results = [];
	for (let i = 0; i < 20; i++) s.add({ line: 0, refHz: 440, refRms: 0.1, micHz: 440, micRms: 0.1 });
	for (let i = 0; i < 20; i++) {
		const r = s.add({ line: 1, refHz: 440, refRms: 0.1, micHz: 0, micRms: 0 });
		if (r) results.push(r);
	}
	const last = s.finishLine();
	assert.deepEqual(results.map((r) => r.rating), ["Perfect"]);
	assert.equal(last?.rating, "Miss");
	assert.equal(s.total, 50);
	assert.equal(s.lines.length, 2);
});

test("Scorer: lines with no reference vocal aren't rated", () => {
	const s = new Scorer();
	for (let i = 0; i < 20; i++) s.add({ line: 0, refHz: 0, refRms: 0, micHz: 300, micRms: 0.1 });
	assert.equal(s.finishLine(), undefined);
	assert.equal(s.total, 0);
});

test("rate / grade thresholds", () => {
	assert.equal(rate(0.9), "Perfect");
	assert.equal(rate(0.65), "Great");
	assert.equal(rate(0.4), "Good");
	assert.equal(rate(0.1), "Miss");
	assert.equal(grade(95), "S");
	assert.equal(grade(70), "B");
	assert.equal(grade(10), "D");
});

test("encodeWav: valid 16-bit stereo PCM header and clipped samples", async () => {
	const { encodeWav } = await import("../src/audio/recorder");
	const left = new Float32Array([0, 0.5, -1, 2]);
	const right = new Float32Array([0, -0.5, 1, -2]);
	const fake = { numberOfChannels: 2, length: 4, sampleRate: 48000, getChannelData: (c: number) => (c ? right : left) } as unknown as AudioBuffer;
	const buf = new DataView(await encodeWav(fake).arrayBuffer());
	const str = (o: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => buf.getUint8(o + i)));
	assert.equal(str(0, 4), "RIFF");
	assert.equal(str(8, 4), "WAVE");
	assert.equal(buf.getUint16(22, true), 2);
	assert.equal(buf.getUint32(24, true), 48000);
	assert.equal(buf.getUint32(40, true), 16);
	assert.equal(buf.byteLength, 44 + 16);
	assert.equal(buf.getInt16(44 + 4 * 2, true), -32768); // left[2] = -1
	assert.equal(buf.getInt16(44 + 6 * 2, true), 32767); // left[3] clipped from 2
	assert.equal(buf.getInt16(44 + 7 * 2, true), -32768); // right[3] clipped from -2
});
