import { ReactiveStore } from "@luna/core";

export const settings = await ReactiveStore.getPluginStorage("TidalSing", {
	/** Added to the playback time before looking up lyrics. Positive = lyrics earlier. */
	offsetMs: 0,
	/** Fall back to lrclib.net when TIDAL has no synced lyrics. */
	useLrclib: true,
	/** Estimate word timings from line timings for the word-by-word fill. */
	estimateWords: true,
});
