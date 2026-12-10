import { MediaItem, PlayState } from "@luna/lib";

import { enterWebPlayer, restoreQuality } from "../audio/quality";
import type { VocalReducer } from "../audio/vocalReducer";
import { StemsController, type AiStatus } from "../stems/controller";
import { SingPanel } from "./SingPanel";
import { findActiveLine, wordProgress } from "../lyrics/activeLine";
import { getLyrics } from "../lyrics/providers";
import type { Lyrics } from "../lyrics/types";
import { activeTrackVideo, PlaybackClock } from "../playback";
import { settings } from "../storage";

const SOURCE_LABEL: Record<string, string> = { tidal: "TIDAL", lrclib: "LRCLIB" };
/** Lines start highlighting slightly early so the singer sees them coming. */
const LEAD_IN = 0.08;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
};

const ICONS = {
	prev: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 5h2v14H6zM20 5v14L9.5 12z"/></svg>`,
	next: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16 5h2v14h-2zM4 5v14l10.5-7z"/></svg>`,
	play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15L19.5 12z"/></svg>`,
	pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/></svg>`,
};
const SEEK_STEP_S = 5;
const KEY_HELP = "Space play/pause · ← → seek 5 s · V vocals on/off · [ ] lyrics timing · Esc close";

const iconButton = (svg: string, label: string, onClick: () => void) => {
	const b = el("button", "ts-btn ts-icon");
	b.innerHTML = svg;
	b.title = label;
	b.setAttribute("aria-label", label);
	b.onclick = onClick;
	return b;
};

/**
 * Paint a cover into a tiny canvas, blurred and darkened once. Scaled up by the browser it's a
 * soft colour wash, and unlike a CSS blur filter it costs nothing per frame.
 */
const paintBackdrop = (canvas: HTMLCanvasElement, src: string) => {
	// No crossOrigin: the canvas is only shown, never read, so a tainted one is fine
	const img = new Image();
	img.onload = () => {
		const g = canvas.getContext("2d");
		if (!g) return;
		g.filter = "blur(3px) saturate(1.6) brightness(0.55)";
		g.clearRect(0, 0, canvas.width, canvas.height);
		// Overdraw so the blur doesn't fade the edges
		g.drawImage(img, -6, -6, canvas.width + 12, canvas.height + 12);
		canvas.style.opacity = "1";
	};
	img.src = src;
};

const formatTime = (sec: number) => {
	const s = Math.max(0, Math.floor(sec));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Fullscreen karaoke overlay. Plain DOM so the render loop stays cheap. */
export class KaraokeView {
	private root?: HTMLDivElement;
	private bg!: HTMLCanvasElement;
	private bgSrc = "";
	private playBtn!: HTMLButtonElement;
	private shownPlaying?: boolean;
	private shownSeek = -1;
	/** Vocal level to go back to when V turns vocals back off. */
	private lastLowLevel = 0;
	private cover!: HTMLImageElement;
	private titleEl!: HTMLDivElement;
	private artistEl!: HTMLDivElement;
	private badge!: HTMLSpanElement;
	private lyricsBox!: HTMLDivElement;
	private scroller!: HTMLDivElement;
	private offsetEl!: HTMLButtonElement;
	private vocalSlider!: HTMLInputElement;
	private vocalValue!: HTMLSpanElement;
	private audioStatus!: HTMLSpanElement;
	private audioTask: Promise<void> = Promise.resolve();
	private sing?: SingPanel;
	private stems?: StemsController;
	private aiEl!: HTMLSpanElement;
	private itemId?: unknown;
	private duration = 0;
	private seekBar!: HTMLInputElement;
	private timeEl!: HTMLSpanElement;
	private totalEl!: HTMLSpanElement;
	private seeking = false;
	private shownSecond = -1;

	private lyrics?: Lyrics;
	private lineEls: HTMLDivElement[] = [];
	private wordEls: HTMLSpanElement[][] = [];
	private active = -2;
	private raf = 0;
	private loadToken = 0;
	private readonly clock = new PlaybackClock();

	constructor(
		private readonly onClose: () => void,
		private readonly reducer: VocalReducer,
	) {}

	get isOpen() {
		return !!this.root;
	}

	async open() {
		if (this.root) return;
		this.build();
		document.addEventListener("keydown", this.onKey, true);
		window.addEventListener("resize", this.onResize);
		this.raf = requestAnimationFrame(this.frame);
		this.reducer.setLevel(settings.vocalLevel);
		if (settings.vocalLevel < 1) void this.ensureAudio();
		const item = await MediaItem.fromPlaybackContext();
		if (item) await this.load(item);
	}

	/** @param force close even with an unsaved recording (plugin unload) */
	close({ force = false } = {}) {
		if (!this.root) return;
		if (!force && this.sing && !this.sing.canClose()) return;
		this.sing?.destroy();
		this.sing = undefined;
		this.stems?.dispose();
		this.stems = undefined;
		this.itemId = undefined;
		cancelAnimationFrame(this.raf);
		document.removeEventListener("keydown", this.onKey, true);
		window.removeEventListener("resize", this.onResize);
		this.root.remove();
		this.root = undefined;
		this.lineEls = [];
		this.wordEls = [];
		// Wait for any quality switch in flight, then hand playback back to the native player
		this.audioTask = this.audioTask.then(async () => {
			this.reducer.disable();
			await restoreQuality();
		});
		this.onClose();
	}

	/** Switch TIDAL to the web player and route it through the vocal reducer. Resolves true when active. */
	private ensureAudio(): Promise<boolean> {
		const task = this.audioTask.then(async () => {
			if (!this.root) return false;
			if (this.reducer.isEnabled) return true;
			this.setAudioStatus("Switching to HIGH quality…");
			const ok = await enterWebPlayer().catch(() => false);
			if (!this.root) return false;
			if (!ok) {
				this.setAudioStatus("Vocal control unavailable");
				return false;
			}
			await this.reducer.enable();
			this.stems?.apply();
			this.setAudioStatus("");
			return true;
		});
		this.audioTask = task.then(() => {});
		return task;
	}

	private setAiStatus(s: AiStatus) {
		if (!this.root) return;
		this.aiEl.textContent = s.text;
		this.aiEl.title = s.detail ?? "";
		this.aiEl.hidden = !s.text;
		this.aiEl.dataset.state = s.state;
	}

	private setAudioStatus(text: string) {
		if (!this.root) return;
		this.audioStatus.textContent = text;
		this.audioStatus.hidden = !text;
	}

	private setVocalLevel(level: number) {
		if (level < 1) this.lastLowLevel = level;
		settings.vocalLevel = level;
		this.reducer.setLevel(level);
		this.showVocalLevel();
		if (level < 1) void this.ensureAudio();
	}

	private showVocalLevel() {
		const pct = Math.round(settings.vocalLevel * 100);
		this.vocalValue.textContent = pct === 0 ? "Off" : pct === 100 ? "Full" : `${pct}%`;
		this.vocalSlider.value = String(pct);
		this.vocalSlider.style.setProperty("--v", String(settings.vocalLevel));
	}

	/** Load lyrics and metadata for a track. Safe to call while a previous load is in flight. */
	async load(item: MediaItem) {
		if (!this.root) return;
		const token = ++this.loadToken;
		this.clock.reset();
		// Quality switches reload the same track; only a different track ends the song
		if (item.id !== this.itemId) {
			if (this.itemId !== undefined) void this.sing?.onTrackChange();
			this.itemId = item.id;
			this.duration = item.duration ?? 0;
			void this.stems?.loadFor(item);
		}
		this.showMessage("Loading lyrics…");

		const [title, artist, cover] = await Promise.all([
			item.title(),
			item.artist().then((a) => a?.name).catch(() => undefined),
			item.coverUrl().catch(() => undefined),
		]);
		if (token !== this.loadToken || !this.root) return;
		this.titleEl.textContent = title ?? "";
		this.artistEl.textContent = artist ?? "";
		this.sing?.setSongTitle([artist, title].filter(Boolean).join(" - "));
		if (cover) {
			this.cover.src = cover;
			this.cover.hidden = false;
			if (cover !== this.bgSrc) {
				this.bgSrc = cover;
				paintBackdrop(this.bg, cover);
			}
		} else this.cover.hidden = true;

		const lyrics = await getLyrics(item, { useLrclib: settings.useLrclib, estimateWords: settings.estimateWords }).catch(() => undefined);
		if (token !== this.loadToken || !this.root) return;
		this.render(lyrics);
	}

	private build() {
		const root = el("div");
		root.id = "tidal-sing-overlay";
		root.setAttribute("role", "dialog");
		root.setAttribute("aria-label", "Karaoke lyrics");

		this.bg = el("canvas", "ts-bg");
		this.bg.width = 48;
		this.bg.height = 48;
		this.bg.style.opacity = "0";
		this.bgSrc = "";

		const header = el("div", "ts-header");
		this.cover = el("img", "ts-cover");
		this.cover.alt = "";
		this.cover.hidden = true;
		const meta = el("div", "ts-meta");
		this.titleEl = el("div", "ts-title");
		this.artistEl = el("div", "ts-artist");
		meta.append(this.titleEl, this.artistEl);
		this.badge = el("span", "ts-badge");
		this.badge.hidden = true;
		const close = el("button", "ts-btn", "✕");
		close.title = "Close (Esc)";
		close.setAttribute("aria-label", "Close karaoke");
		close.onclick = () => this.close();
		this.sing = new SingPanel(root, this.reducer, () => this.ensureAudio());
		header.append(this.cover, meta, el("div", "ts-spacer"), this.sing.scoreEl, this.badge, close);

		this.lyricsBox = el("div", "ts-lyrics");
		this.scroller = el("div", "ts-scroller");
		this.lyricsBox.append(this.scroller);
		this.sing.mount(this.lyricsBox);

		const seek = el("div", "ts-seek");
		this.timeEl = el("span", "ts-time", "0:00");
		this.totalEl = el("span", "ts-time", "0:00");
		this.seekBar = el("input", "ts-seekbar");
		this.seekBar.type = "range";
		this.seekBar.min = "0";
		this.seekBar.max = "1000";
		this.seekBar.step = "any";
		this.seekBar.value = "0";
		this.seekBar.setAttribute("aria-label", "Song position");
		// Preview while dragging, seek on release. (Not on pointerdown: a click that doesn't move
		// the value fires no change event, which would leave the bar frozen.)
		this.seekBar.oninput = () => {
			this.seeking = true;
			this.seekBar.style.setProperty("--p", String(Number(this.seekBar.value) / 1000));
			this.showTime(this.seekTarget());
		};
		this.seekBar.onchange = () => {
			const t = this.seekTarget();
			this.seeking = false;
			if (this.duration > 0) PlayState.seek(t);
		};
		// Dragged back to where it started: no change event, so let the bar follow playback again
		this.seekBar.addEventListener("pointerup", () => setTimeout(() => (this.seeking = false)));
		this.playBtn = iconButton(ICONS.play, "Play (Space)", () => this.togglePlay());
		const transport = el("div", "ts-transport");
		transport.append(
			iconButton(ICONS.prev, "Previous", () => PlayState.previous()),
			this.playBtn,
			iconButton(ICONS.next, "Next", () => PlayState.next()),
		);
		this.shownPlaying = undefined;
		this.shownSeek = -1;
		seek.append(transport, this.timeEl, this.seekBar, this.totalEl);

		const footer = el("div", "ts-footer");
		const hint = el("span", "ts-hint", "Click a line to jump · Space pause · Esc close");
		hint.title = KEY_HELP;

		const vocals = el("label", "ts-vocals");
		vocals.title = "Vocal volume. Lower it to sing along.";
		this.vocalSlider = el("input", "ts-slider");
		this.vocalSlider.type = "range";
		this.vocalSlider.min = "0";
		this.vocalSlider.max = "100";
		this.vocalSlider.step = "1";
		this.vocalSlider.value = String(Math.round(settings.vocalLevel * 100));
		this.vocalSlider.setAttribute("aria-label", "Vocal volume");
		this.vocalSlider.oninput = () => this.setVocalLevel(Number(this.vocalSlider.value) / 100);
		this.vocalValue = el("span", "ts-vocal-value");
		this.aiEl = el("span", "ts-ai");
		this.aiEl.hidden = true;
		this.stems = new StemsController(this.reducer, (st) => this.setAiStatus(st));
		this.audioStatus = el("span", "ts-audio-status");
		this.audioStatus.hidden = true;
		vocals.append(el("span", "ts-vocal-label", "Vocals"), this.vocalSlider, this.vocalValue);

		const minus = el("button", "ts-btn", "−");
		minus.title = "Lyrics too early: show them 0.1 s later ([)";
		minus.setAttribute("aria-label", "Show lyrics later");
		minus.onclick = () => this.nudge(-100);
		this.offsetEl = el("button", "ts-offset");
		this.offsetEl.title = "Lyrics timing. Click to reset.";
		this.offsetEl.onclick = () => this.nudge(-settings.offsetMs);
		const plus = el("button", "ts-btn", "+");
		plus.title = "Lyrics too late: show them 0.1 s earlier (])";
		plus.setAttribute("aria-label", "Show lyrics earlier");
		plus.onclick = () => this.nudge(100);
		const sync = el("div", "ts-sync");
		sync.append(minus, this.offsetEl, plus);
		footer.append(vocals, this.aiEl, this.sing.singBtn, this.sing.recBtn, this.audioStatus, el("div", "ts-spacer"), sync, el("div", "ts-spacer"), hint);
		this.updateOffset();
		this.showVocalLevel();

		root.append(this.bg, el("div", "ts-vignette"), header, this.lyricsBox, this.sing.lane, seek, footer);
		document.body.append(root);
		this.root = root;
	}

	private showMessage(text: string) {
		this.lyrics = undefined;
		this.scroller.replaceChildren();
		this.lineEls = [];
		this.wordEls = [];
		this.lyricsBox.querySelector(".ts-empty")?.remove();
		this.lyricsBox.append(el("div", "ts-empty", text));
		this.badge.hidden = true;
	}

	private render(lyrics: Lyrics | undefined) {
		this.lyricsBox.querySelector(".ts-empty")?.remove();
		this.scroller.replaceChildren();
		this.scroller.style.transform = "";
		this.lineEls = [];
		this.wordEls = [];
		this.active = -2;

		if (!lyrics || lyrics.lines.length === 0) {
			this.showMessage("No lyrics found for this track");
			return;
		}
		this.lyrics = lyrics;
		this.badge.hidden = false;
		this.badge.textContent = `${SOURCE_LABEL[lyrics.source] ?? lyrics.source}${lyrics.synced ? "" : " · unsynced"}`;
		this.lyricsBox.classList.toggle("ts-unsynced", !lyrics.synced);
		this.scroller.dir = lyrics.isRightToLeft ? "rtl" : "ltr";

		for (const line of lyrics.lines) {
			const lineEl = el("div", "ts-line");
			const words: HTMLSpanElement[] = [];
			if (!line.text) {
				lineEl.classList.add("ts-break");
				lineEl.textContent = "♪";
			} else if (line.words.length) {
				for (const w of line.words) {
					const span = el("span", "ts-word", w.text);
					words.push(span);
					lineEl.append(span);
				}
			} else lineEl.textContent = line.text;

			if (lyrics.synced) lineEl.onclick = () => PlayState.seek(Math.max(0, line.start - settings.offsetMs / 1000));
			this.lineEls.push(lineEl);
			this.wordEls.push(words);
			this.scroller.append(lineEl);
		}
	}

	private seekTarget() {
		return (Number(this.seekBar.value) / 1000) * this.duration;
	}

	private showTime(t: number) {
		const s = Math.floor(t);
		if (s === this.shownSecond) return;
		this.shownSecond = s;
		this.timeEl.textContent = formatTime(s);
	}

	private updateSeek(t: number) {
		if (!this.duration) {
			// Media Source streams can report Infinity until the end is known
			const d = activeTrackVideo()?.duration ?? 0;
			this.duration = Number.isFinite(d) ? d : 0;
		}
		const total = formatTime(this.duration);
		if (this.totalEl.textContent !== total) this.totalEl.textContent = total;
		if (this.seeking) return;
		const p = this.duration > 0 ? Math.min(1, Math.max(0, t / this.duration)) : 0;
		// 1/2000 steps: smooth, without restyling the bar on every frame
		const step = Math.round(p * 2000);
		if (step !== this.shownSeek) {
			this.shownSeek = step;
			this.seekBar.value = String(step / 2);
			this.seekBar.style.setProperty("--p", String(step / 2000));
		}
		this.showTime(t);
	}

	private frame = () => {
		this.raf = requestAnimationFrame(this.frame);
		this.stems?.frame();
		const now = this.clock.now();
		this.updateSeek(now);
		const playing = PlayState.playing;
		if (playing !== this.shownPlaying) {
			this.shownPlaying = playing;
			this.playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
			const label = playing ? "Pause (Space)" : "Play (Space)";
			this.playBtn.title = label;
			this.playBtn.setAttribute("aria-label", label);
		}
		const lyrics = this.lyrics;
		if (!lyrics?.synced) {
			this.sing?.frame(-1);
			return;
		}

		// The vocal reducer delays the audio slightly; follow what's heard, not what's decoded
		const t = now - this.reducer.latency + settings.offsetMs / 1000 + LEAD_IN;
		const idx = findActiveLine(lyrics.lines, t);
		// Instrumental breaks aren't scored
		this.sing?.frame(idx >= 0 && lyrics.lines[idx].text ? idx : -1);
		if (idx !== this.active) this.setActive(idx);
		if (idx < 0) return;

		const words = this.wordEls[idx];
		const line = lyrics.lines[idx];
		for (let i = 0; i < words.length; i++) {
			const p = wordProgress(line.words[i], t).toFixed(3);
			const span = words[i] as HTMLSpanElement & { _p?: string };
			// Most words are either not reached or done: skip the style write when nothing moved
			if (span._p === p) continue;
			span._p = p;
			span.style.setProperty("--p", p);
			span.classList.toggle("ts-done", p === "1.000");
		}
	};

	private setActive(idx: number) {
		const prev = this.active;
		this.active = idx;
		this.lineEls.forEach((lineEl, i) => {
			lineEl.classList.toggle("ts-active", i === idx);
			lineEl.classList.toggle("ts-past", i < idx);
			lineEl.classList.toggle("ts-near", Math.abs(i - idx) === 1);
		});
		if (prev >= 0)
			for (const w of (this.wordEls[prev] ?? []) as (HTMLSpanElement & { _p?: string })[]) {
				w._p = "1.000";
				w.style.setProperty("--p", "1");
			}
		this.scrollTo(idx);
	}

	private scrollTo(idx: number) {
		const target = this.lineEls[Math.max(0, idx)];
		if (!target) return;
		// Keep the active line a little above center, like Apple Music
		const anchor = this.lyricsBox.clientHeight * 0.38;
		const y = anchor - target.offsetTop - target.offsetHeight / 2;
		this.scroller.style.transform = `translateY(${y}px)`;
	}

	private nudge(ms: number) {
		settings.offsetMs = Math.round(settings.offsetMs + ms);
		this.updateOffset();
	}

	private updateOffset() {
		const ms = settings.offsetMs;
		this.offsetEl.textContent = ms === 0 ? "Lyrics in sync" : `Lyrics ${ms > 0 ? "+" : "−"}${(Math.abs(ms) / 1000).toFixed(1)} s`;
	}

	private togglePlay() {
		if (PlayState.playing) PlayState.pause();
		else PlayState.play();
	}

	private seekBy(seconds: number) {
		const now = this.clock.now();
		const end = this.duration > 0 ? this.duration - 1 : Infinity;
		PlayState.seek(Math.max(0, Math.min(end, now + seconds)));
	}

	private onKey = (e: KeyboardEvent) => {
		if (e.ctrlKey || e.altKey || e.metaKey) return;
		// Holding Space or V shouldn't flip back and forth
		if (e.repeat && (e.key === " " || e.key.toLowerCase() === "v")) return e.preventDefault();
		const target = e.target as HTMLElement | null;
		// Text fields and the recording's audio player keep their keys. A slider keeps the arrows
		// (it stays focused after dragging), but Space still plays/pauses, also over a focused button.
		if (target?.closest("textarea, select, audio, input:not([type=range])")) return;
		const onSlider = target instanceof HTMLInputElement && target.type === "range";
		let handled = true;
		if (e.key === "Escape") this.close();
		else if (e.key === "[") this.nudge(-100);
		else if (e.key === "]") this.nudge(100);
		else if (e.key === " ") this.togglePlay();
		else if (onSlider) handled = false;
		else if (e.key === "ArrowLeft") this.seekBy(-SEEK_STEP_S);
		else if (e.key === "ArrowRight") this.seekBy(SEEK_STEP_S);
		else if (e.key === "v" || e.key === "V") this.setVocalLevel(settings.vocalLevel < 1 ? 1 : this.lastLowLevel);
		else handled = false;
		if (!handled) return;
		// TIDAL has its own shortcuts behind the overlay; don't let it act on these too
		e.stopPropagation();
		e.preventDefault();
	};

	private onResize = () => this.scrollTo(this.active);
}
