import type { LunaUnload, Tracer } from "@luna/core";
import { MediaItem, redux } from "@luna/lib";

type Trace = ReturnType<typeof Tracer>["trace"];

/**
 * Step 0 of the plan. Answers:
 *  1. Is there an <audio>/<video> element in the renderer playing the track?
 *  2. Which redux state/actions carry playback time, seek, pause, track change?
 *  3. Where do lyrics come from (MediaItem accessor or /lyrics request)?
 *  4. Can Web Audio tap the element without silencing it (DRM gate)?
 * Results go to the devtools console (Ctrl+Shift+I in TIDAL) prefixed [TidalSing].
 */
export function runSpike(unloads: Set<LunaUnload>, trace: Trace) {
	const log = (...args: unknown[]) => console.log("[TidalSing:spike]", ...args);

	// 1. Media elements
	const describeMedia = () =>
		[...document.querySelectorAll<HTMLMediaElement>("audio,video")].map((el) => ({
			tag: el.tagName,
			src: el.currentSrc || el.src,
			currentTime: el.currentTime,
			paused: el.paused,
			duration: el.duration,
		}));
	const mediaTimer = setInterval(() => log("media elements", describeMedia()), 5000);
	unloads.add(() => clearInterval(mediaTimer));

	// 2. Redux: top-level state keys once, then playback-ish actions as they happen
	log("redux state keys", Object.keys(redux.store.getState()));
	const state = redux.store.getState() as Record<string, unknown>;
	log("playbackControls", state.playbackControls);

	const interesting = /playback|player|seek|lyrics|track|media/i;
	const origDispatch = redux.store.dispatch;
	redux.store.dispatch = ((action: { type?: string; payload?: unknown }) => {
		if (action?.type && interesting.test(action.type)) log("action", action.type, action.payload);
		return origDispatch(action as never);
	}) as typeof origDispatch;
	unloads.add(() => {
		redux.store.dispatch = origDispatch;
	});

	// 3. Lyrics: list MediaItem methods and watch network calls mentioning lyrics
	MediaItem.onMediaTransition(unloads, async (item) => {
		const proto = Object.getPrototypeOf(item);
		log("MediaItem methods", Object.getOwnPropertyNames(proto));
		const lyricsFn = (item as unknown as Record<string, unknown>).lyrics;
		if (typeof lyricsFn === "function") {
			try {
				log("MediaItem.lyrics()", await (lyricsFn as () => Promise<unknown>).call(item));
			} catch (e) {
				log("MediaItem.lyrics() failed", e);
			}
		}
	});

	const origFetch = window.fetch;
	window.fetch = async (...args: Parameters<typeof fetch>) => {
		const res = await origFetch(...args);
		const url = String(args[0] instanceof Request ? args[0].url : args[0]);
		if (/lyrics/i.test(url)) {
			res.clone()
				.json()
				.then((body) => log("lyrics response", url, body))
				.catch(() => log("lyrics response (non-JSON)", url));
		}
		return res;
	};
	unloads.add(() => {
		window.fetch = origFetch;
	});

	// 4. DRM / Web Audio gate. Run manually from devtools: TidalSingSpike.tapAudio()
	let ctx: AudioContext | undefined;
	const tapAudio = () => {
		const el = document.querySelector<HTMLMediaElement>("audio,video");
		if (!el) return log("tapAudio: no media element found (likely native playback)");
		ctx ??= new AudioContext();
		const src = ctx.createMediaElementSource(el);
		const analyser = ctx.createAnalyser();
		src.connect(analyser).connect(ctx.destination);
		const buf = new Float32Array(analyser.fftSize);
		setTimeout(() => {
			analyser.getFloatTimeDomainData(buf);
			const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
			log(`tapAudio: peak=${peak.toFixed(4)} -> ${peak > 0.001 ? "GATE PASS (audio readable)" : "silent: DRM or not playing"}`);
		}, 1500);
	};
	(window as unknown as Record<string, unknown>).TidalSingSpike = { tapAudio, describeMedia };
	unloads.add(() => {
		delete (window as unknown as Record<string, unknown>).TidalSingSpike;
		void ctx?.close();
	});

	trace.msg.log("TidalSing spike loaded: open devtools and play a track. Run TidalSingSpike.tapAudio() to test the audio gate.");
}
