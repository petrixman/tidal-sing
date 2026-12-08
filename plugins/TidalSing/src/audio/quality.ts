import { PlayState, redux } from "@luna/lib";

import { settings } from "../storage";

/**
 * TIDAL plays LOSSLESS and above through its native player, which Web Audio can't reach.
 * HIGH (320 kbps AAC) and LOW play through Shaka in a <video> element, so karaoke mode
 * switches to HIGH while vocal reduction is on and restores the user's quality afterwards.
 */
const WEB_QUALITY = "HIGH";
const WEB_QUALITIES = new Set(["HIGH", "LOW"]);

type Quality = string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const activePlayer = () => (PlayState as unknown as { playerModule?: { activePlayer?: { name?: string } } }).playerModule?.activePlayer;
export const isWebPlayer = () => activePlayer()?.name === "shakaPlayer";

const currentQuality = (): Quality => redux.store.getState().settings.quality.streaming as Quality;
const setQuality = (to: Quality) =>
	// Typed as a plain string in @luna/lib, but TIDAL expects { from, to }
	(redux.actions["settings/SET_STREAMING_QUALITY"] as unknown as (p: { from: Quality; to: Quality }) => void)({ from: currentQuality(), to });

/** Reload the current track so TIDAL picks the player for the new quality, keeping position and play state. */
async function reloadCurrentTrack(wantWeb: boolean) {
	const index = redux.store.getState().playQueue.currentIndex;
	if (index === undefined || index < 0) return;
	const time = PlayState.currentTime;
	const wasPlaying = PlayState.playing;
	redux.actions["playQueue/MOVE_TO"](index);
	// Wait until the new player has actually started the track (time reset, then moving), up to ~8 s.
	// Seeking earlier gets overwritten when the track finishes loading.
	let restarted = false;
	for (let i = 0; i < 80; i++) {
		await sleep(100);
		if (isWebPlayer() !== wantWeb) continue;
		const t = PlayState.currentTime;
		if (!restarted) restarted = t < 1;
		else if (t > 0.15) break;
	}
	if (time > 1) {
		PlayState.seek(time);
		await sleep(300);
	}
	if (!wasPlaying) PlayState.pause();
}

/** Make sure playback runs through the web player. Resolves true when it does. */
export async function enterWebPlayer(): Promise<boolean> {
	if (isWebPlayer()) return true;
	const quality = currentQuality();
	if (!WEB_QUALITIES.has(quality)) {
		settings.savedQuality = quality;
		setQuality(WEB_QUALITY);
	}
	await reloadCurrentTrack(true);
	return isWebPlayer();
}

/** Put back the quality the user had before karaoke mode, if we changed it. */
export async function restoreQuality({ reload = true } = {}) {
	const saved = settings.savedQuality;
	if (!saved) return;
	settings.savedQuality = "";
	if (currentQuality() === saved) return;
	setQuality(saved);
	if (reload && redux.store.getState().playQueue.currentIndex !== undefined) await reloadCurrentTrack(false);
}
