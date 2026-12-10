import { PlayState, redux } from "@luna/lib";

import { Mic } from "../audio/mic";
import { hzToMidi, yin } from "../audio/pitch";
import { Recorder, safeFilename, saveBlob, toWav } from "../audio/recorder";
import type { VocalReducer } from "../audio/vocalReducer";
import { Scorer, grade, tickCredit, type LineResult } from "../scoring";
import { settings } from "../storage";

const TICK_MS = 33;
const LANE_SECONDS = 6;
const RATING_COLORS: Record<string, string> = { Perfect: "#5effa1", Great: "#7fd4ff", Good: "#ffd36e", Miss: "#ff7a7a" };

type LanePoint = { at: number; ref?: number; mic?: number; credit?: number };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
};

/** Downsample by 2, averaging pairs (a simple low-pass so nothing aliases into the voice range). */
const halve = (src: Float32Array, out: Float32Array) => {
	for (let i = 0; i < out.length; i++) out[i] = 0.5 * (src[2 * i] + src[2 * i + 1]);
	return out;
};

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Singing features of the karaoke view: mic, pitch lane, scoring and recording.
 * The view owns the DOM it's mounted into and drives `frame()` from its render loop.
 */
export class SingPanel {
	readonly singBtn: HTMLButtonElement;
	readonly recBtn: HTMLButtonElement;
	readonly scoreEl: HTMLDivElement;
	readonly lane: HTMLCanvasElement;
	private ratingEl: HTMLDivElement;
	private overlayHost: HTMLElement;

	private mic: Mic;
	private recorder?: Recorder;
	private take?: { blob: Blob; name: string; seconds: number };
	private scorer = new Scorer();
	private micAn: AnalyserNode;
	private refAn: AnalyserNode;
	private micBuf: Float32Array<ArrayBuffer>;
	private refBuf: Float32Array<ArrayBuffer>;
	private micHalf = new Float32Array(1024);
	private refHalf = new Float32Array(1024);
	private shownScore = "";
	private refHistory: { at: number; hz: number; rms: number }[] = [];
	private points: LanePoint[] = [];
	private lastTick = 0;
	private line = -1;
	private songTitle = "";
	private warnedClose = false;

	constructor(
		host: HTMLElement,
		private readonly reducer: VocalReducer,
		/** Make sure the song runs through the reducer (needed for the pitch reference and recording). */
		private readonly ensureAudio: () => Promise<boolean>,
	) {
		this.overlayHost = host;
		const ctx = reducer.ctx;
		this.mic = new Mic(ctx);
		this.micAn = new AnalyserNode(ctx, { fftSize: 2048 });
		this.refAn = new AnalyserNode(ctx, { fftSize: 2048 });
		this.micBuf = new Float32Array(this.micAn.fftSize);
		this.refBuf = new Float32Array(this.refAn.fftSize);
		this.mic.output.connect(this.micAn);
		reducer.vocalTap.connect(this.refAn);

		this.singBtn = el("button", "ts-btn ts-toggle", "🎤 Sing");
		this.singBtn.title = "Score your singing with the microphone";
		this.singBtn.onclick = () => void this.toggleSing();
		this.recBtn = el("button", "ts-btn ts-toggle ts-rec", "● Rec");
		this.recBtn.title = "Record yourself over the instrumental (the original vocals are left out)";
		this.recBtn.onclick = () => void this.toggleRec();

		this.scoreEl = el("div", "ts-score");
		this.scoreEl.hidden = true;
		this.lane = el("canvas", "ts-lane");
		this.lane.hidden = true;
		this.ratingEl = el("div", "ts-rating");
	}

	/** Mount the floating parts (rating popup) once the view's DOM exists. */
	mount(lyricsBox: HTMLElement) {
		lyricsBox.append(this.ratingEl);
	}

	get singing() {
		return this.mic.isOn;
	}

	setSongTitle(title: string) {
		this.songTitle = title;
	}

	// #region Mic & scoring

	private async toggleSing(force?: boolean) {
		const on = force ?? !this.mic.isOn;
		if (!on) {
			if (this.recorder?.state !== "inactive" && this.recorder) await this.stopRec();
			this.mic.stop();
			this.updateButtons();
			this.lane.hidden = true;
			return true;
		}
		try {
			await this.mic.start();
		} catch (e) {
			this.flash(`Microphone unavailable: ${e instanceof Error ? e.message : e}`, "#ff7a7a", 4000);
			return false;
		}
		this.mic.setMonitor(settings.micMonitor ? 0.8 : 0);
		this.lane.hidden = false;
		this.scoreEl.hidden = false;
		this.updateButtons();
		this.renderScore();
		if (!(await this.ensureAudio())) this.flash("Scoring needs the web player; vocal reference unavailable", "#ffd36e", 4000);
		else this.flash("Headphones recommended", "#ffffffcc", 2000);
		return true;
	}

	/** Called every animation frame. `line` is the active lyric line index or -1 between lines. */
	frame(line: number) {
		this.line = line;
		if (this.recorder) {
			const pc = redux.store.getState().playbackControls;
			// Stems reach the recorder at full level; TIDAL's own audio has its volume applied already
			this.recorder.setListeningVolume(this.reducer.usingStems || pc.muted ? 1 : pc.volume / 100);
			if (PlayState.playing) this.recorder.resume();
			else this.recorder.pause();
			if (this.recorder.state !== "inactive") this.recBtn.textContent = `■ ${fmtTime(this.recorder.elapsed)}`;
		}
		if (!this.mic.isOn) return;
		const now = performance.now();
		if (now - this.lastTick >= TICK_MS && PlayState.playing) {
			this.lastTick = now;
			this.tick(now);
		}
		this.drawLane(now);
	}

	private tick(now: number) {
		this.micAn.getFloatTimeDomainData(this.micBuf);
		this.refAn.getFloatTimeDomainData(this.refBuf);
		// Voices stay under 1 kHz, so half the sample rate is plenty and YIN gets 4x cheaper
		const sr = this.reducer.ctx.sampleRate / 2;
		const mic = yin(halve(this.micBuf, this.micHalf), sr, { minHz: 80, maxHz: 1000, minRms: 0.01 });
		const ref = yin(halve(this.refBuf, this.refHalf), sr, { minHz: 80, maxHz: 1000, minRms: 0.0005, threshold: 0.2 });
		let micRms = 0;
		for (const x of this.micBuf) micRms += x * x;
		micRms = Math.sqrt(micRms / this.micBuf.length);
		let refRms = 0;
		for (const x of this.refBuf) refRms += x * x;
		refRms = Math.sqrt(refRms / this.refBuf.length);

		// You hear the song after output latency and the mic adds input latency, so compare
		// your voice with the reference from that long ago.
		this.refHistory.push({ at: now, hz: ref.hz, rms: refRms });
		const lagMs = (this.reducer.ctx.outputLatency + this.mic.latency) * 1000;
		while (this.refHistory.length > 2 && this.refHistory[1].at <= now - lagMs) this.refHistory.shift();
		const r = this.refHistory[0];

		const result = this.scorer.add({ line: this.line, refHz: r.hz, refRms: r.rms, micHz: mic.hz, micRms });
		if (result) this.showRating(result);

		const credit = this.line >= 0 && r.hz > 0 ? tickCredit({ refHz: r.hz, micHz: mic.hz, micRms }, true) : undefined;
		this.points.push({
			at: now,
			ref: r.hz > 0 ? hzToMidi(r.hz) : undefined,
			mic: mic.hz > 0 ? hzToMidi(mic.hz) : undefined,
			credit,
		});
		while (this.points.length && this.points[0].at < now - LANE_SECONDS * 1000) this.points.shift();
		this.renderScore();
	}

	private showRating(r: LineResult) {
		this.flash(r.rating === "Miss" ? "Miss" : `${r.rating}!`, RATING_COLORS[r.rating], 1100);
	}

	private flash(text: string, color: string, ms: number) {
		const e = this.ratingEl;
		e.textContent = text;
		e.style.color = color;
		e.classList.remove("ts-show");
		void e.offsetWidth;
		e.classList.add("ts-show");
		clearTimeout((e as unknown as { _t?: number })._t);
		(e as unknown as { _t?: number })._t = window.setTimeout(() => e.classList.remove("ts-show"), ms);
	}

	private renderScore() {
		const total = this.scorer.total;
		const n = this.scorer.lines.length;
		// Called ~30 times a second; only rebuild when it changes
		const key = `${n}:${total}`;
		if (key === this.shownScore) return;
		this.shownScore = key;
		this.scoreEl.replaceChildren(
			el("span", "ts-score-num", n ? String(total) : "–"),
			el("span", "ts-score-label", n ? `Grade ${grade(total)} · ${n} line${n === 1 ? "" : "s"}` : "Sing along to score"),
		);
	}

	private drawLane(now: number) {
		const c = this.lane;
		const dpr = window.devicePixelRatio || 1;
		const w = c.clientWidth * dpr;
		const h = c.clientHeight * dpr;
		if (!w || !h) return;
		if (c.width !== w || c.height !== h) {
			c.width = w;
			c.height = h;
		}
		const g = c.getContext("2d")!;
		g.clearRect(0, 0, w, h);

		// Center the view on the reference's recent median note, ±1 octave
		const refs = this.points.map((p) => p.ref).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
		const center = refs.length ? refs[Math.floor(refs.length / 2)] : 60;
		const lo = center - 12;
		const hi = center + 12;
		const y = (m: number) => h - ((m - lo) / (hi - lo)) * h;
		const x = (at: number) => w - ((now - at) / (LANE_SECONDS * 1000)) * w;

		// Semitone grid
		g.strokeStyle = "rgba(255,255,255,0.06)";
		g.lineWidth = 1;
		for (let m = Math.ceil(lo); m <= hi; m++) {
			g.beginPath();
			g.moveTo(0, y(m));
			g.lineTo(w, y(m));
			g.stroke();
		}

		const bar = Math.max(3, (TICK_MS / (LANE_SECONDS * 1000)) * w + 1);
		const thick = Math.max(4, h / 18);
		// Reference vocal
		g.fillStyle = "rgba(255,255,255,0.28)";
		for (const p of this.points) if (p.ref !== undefined) g.fillRect(x(p.at) - bar, y(p.ref) - thick / 2, bar, thick);
		// Your voice, folded to the reference octave and colored by accuracy
		for (const p of this.points) {
			if (p.mic === undefined) continue;
			let m = p.mic;
			const target = p.ref ?? center;
			while (m - target > 6) m -= 12;
			while (target - m > 6) m += 12;
			const credit = p.credit;
			g.fillStyle = credit === undefined ? "rgba(255,255,255,0.7)" : credit >= 1 ? "#5effa1" : credit > 0.4 ? "#ffd36e" : "#ff7a7a";
			g.beginPath();
			g.arc(x(p.at), y(m), thick * 0.45, 0, Math.PI * 2);
			g.fill();
		}
	}

	// #endregion

	// #region Recording

	private async toggleRec() {
		if (this.recorder && this.recorder.state !== "inactive") return this.stopRec();
		if (this.take) return this.showTake();
		if (!this.mic.isOn && !(await this.toggleSing(true))) return;
		if (!(await this.ensureAudio())) return this.flash("Recording needs the web player", "#ff7a7a", 3000);
		this.recorder ??= new Recorder(this.reducer.ctx, this.reducer.instrumentalTap, this.mic.output);
		this.recorder.start(this.reducer.ctx.outputLatency + this.mic.latency);
		this.recBtn.classList.add("ts-on");
		this.flash("Recording", "#ff7a7a", 1200);
	}

	private async stopRec() {
		const seconds = this.recorder?.elapsed ?? 0;
		const blob = await this.recorder?.stop();
		this.recBtn.classList.remove("ts-on");
		this.updateButtons();
		if (!blob) return;
		// A new take deserves its own warning before closing throws it away
		this.warnedClose = false;
		this.take = { blob, seconds, name: safeFilename(`${this.songTitle} (TIDAL Sing ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", ".")})`) };
		this.showTake();
	}

	/** Dialog to preview, save or discard the last recording. */
	private showTake() {
		const take = this.take;
		if (!take) return;
		this.overlayHost.querySelector(".ts-take")?.remove();
		const box = el("div", "ts-take");
		const card = el("div", "ts-card");
		const url = URL.createObjectURL(take.blob);
		const audio = el("audio");
		audio.controls = true;
		audio.src = url;
		const status = el("div", "ts-card-sub", `${fmtTime(take.seconds)} recorded`);
		const actions = el("div", "ts-card-actions");
		const close = () => {
			audio.pause();
			URL.revokeObjectURL(url);
			box.remove();
		};
		const wavBtn = el("button", "ts-btn ts-primary", "Save WAV");
		wavBtn.onclick = async () => {
			wavBtn.disabled = true;
			status.textContent = "Encoding WAV…";
			try {
				saveBlob(await toWav(take.blob, this.reducer.ctx), `${take.name}.wav`);
				status.textContent = "Saved to your downloads";
			} catch (e) {
				status.textContent = `Couldn't encode WAV: ${e}`;
			}
			wavBtn.disabled = false;
		};
		const webmBtn = el("button", "ts-btn", "Save WebM");
		webmBtn.onclick = () => {
			saveBlob(take.blob, `${take.name}.webm`);
			status.textContent = "Saved to your downloads";
		};
		const keepBtn = el("button", "ts-btn", "Later");
		keepBtn.title = "Hide this. Click Rec again to get back to it.";
		keepBtn.onclick = close;
		const discardBtn = el("button", "ts-btn ts-danger", "Discard");
		discardBtn.onclick = () => {
			this.take = undefined;
			this.warnedClose = false;
			this.updateButtons();
			close();
		};
		actions.append(wavBtn, webmBtn, keepBtn, discardBtn);
		card.append(el("div", "ts-card-title", "Your recording"), el("div", "ts-card-sub", take.name), audio, status, actions);
		box.append(card);
		this.overlayHost.append(box);
		this.updateButtons();
	}

	// #endregion

	/** Track changed: wrap up the score and any recording for the previous song. */
	async onTrackChange() {
		const finished = this.scorer.finishLine();
		if (finished) this.showRating(finished);
		if (this.scorer.lines.length >= 3) this.showResults();
		this.scorer.reset();
		this.points = [];
		this.refHistory = [];
		this.renderScore();
		if (this.recorder && this.recorder.state !== "inactive") await this.stopRec();
	}

	private showResults() {
		const lines = this.scorer.lines;
		const total = this.scorer.total;
		const counts = { Perfect: 0, Great: 0, Good: 0, Miss: 0 };
		for (const l of lines) counts[l.rating]++;
		this.overlayHost.querySelector(".ts-results")?.remove();
		const box = el("div", "ts-results");
		const card = el("div", "ts-card");
		card.append(
			el("div", "ts-card-sub", this.songTitle),
			el("div", "ts-big-grade", grade(total)),
			el("div", "ts-card-title", `${total} points`),
			el("div", "ts-card-sub", Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(" · ")),
		);
		const ok = el("button", "ts-btn ts-primary", "Nice");
		ok.onclick = () => box.remove();
		const actions = el("div", "ts-card-actions");
		actions.append(ok);
		card.append(actions);
		box.append(card);
		this.overlayHost.append(box);
		setTimeout(() => box.remove(), 12000);
	}

	/** False (once) when closing would lose an unsaved recording. */
	canClose(): boolean {
		const unsaved = this.take || (this.recorder && this.recorder.state !== "inactive");
		if (!unsaved || this.warnedClose) return true;
		this.warnedClose = true;
		this.flash("Unsaved recording. Close again to discard it.", "#ffd36e", 3500);
		if (this.take) this.showTake();
		return false;
	}

	private updateButtons() {
		this.singBtn.classList.toggle("ts-on", this.mic.isOn);
		this.singBtn.setAttribute("aria-pressed", String(this.mic.isOn));
		const recording = !!this.recorder && this.recorder.state !== "inactive";
		this.recBtn.setAttribute("aria-pressed", String(recording));
		if (!recording) this.recBtn.textContent = this.take ? "● Take ready" : "● Rec";
	}

	/** View closed: release the mic and drop everything. */
	destroy() {
		this.recorder?.dispose();
		this.recorder = undefined;
		this.mic.dispose();
		this.micAn.disconnect();
		try {
			this.reducer.vocalTap.disconnect(this.refAn);
		} catch {
			// Already disconnected (reducer disposed first on plugin unload)
		}
		this.take = undefined;
	}
}
