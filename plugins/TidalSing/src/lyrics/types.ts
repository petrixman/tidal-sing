/** Times are in seconds from the start of the track. */
export interface Word {
	start: number;
	end: number;
	text: string;
}

export interface Line {
	start: number;
	end: number;
	text: string;
	/** Word timings. `estimated` is true when derived from line timing, not from the source. */
	words: Word[];
	estimated: boolean;
}

export type LyricsSource = "tidal" | "lrclib" | "none";

export interface Lyrics {
	/** True when lines carry timestamps. Unsynced lyrics are shown as static text. */
	synced: boolean;
	lines: Line[];
	source: LyricsSource;
	/** e.g. "MUSIXMATCH" for TIDAL lyrics */
	provider?: string;
	isRightToLeft?: boolean;
}
