import { ReactiveStore } from "@luna/core";

export const settings = await ReactiveStore.getPluginStorage("TidalSing", {
	/** Added to the playback time before looking up lyrics. Positive = lyrics earlier. */
	offsetMs: 0,
	/** Fall back to lrclib.net when TIDAL has no synced lyrics. */
	useLrclib: true,
	/** Estimate word timings from line timings for the word-by-word fill. */
	estimateWords: true,
	/** Vocal level in the karaoke view, 0 = vocals removed, 1 = original mix. */
	vocalLevel: 0,
	/** Quality to restore after karaoke mode switched to the web player ("" = nothing to restore). */
	savedQuality: "",
	/** Play your mic through the speakers/headphones while singing. */
	micMonitor: false,
	/** Use the local AI helper to separate vocals (falls back to the basic remover). */
	aiStems: true,
	/** "fast" (MDX-Net), "best" (BS-Roformer, swapped in when ready) or "auto" (best when the machine is quick enough). */
	aiQuality: "auto" as "auto" | "fast" | "best",
	/** Folder with tidal_sing_helper.py and its .venv, so the plugin can start it. */
	helperDir: "",
});
