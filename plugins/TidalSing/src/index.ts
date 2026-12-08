import { LunaUnload, Tracer } from "@luna/core";
import { MediaItem, StyleTag } from "@luna/lib";

import { restoreQuality } from "./audio/quality";
import { VocalReducer } from "./audio/vocalReducer";
import { ping } from "./stems/client";
import { settings } from "./storage";
import { mountEntryButton } from "./ui/entry";
import { KaraokeView } from "./ui/KaraokeView";
import { css } from "./ui/styles";

export const { trace } = Tracer("[TidalSing]");

// Functions in unloads are called when the plugin is unloaded.
export const unloads = new Set<LunaUnload>();

export { Settings } from "./Settings";

new StyleTag("tidal-sing-styles", unloads, css);

// Left over from a session that ended with karaoke open (crash, TIDAL closed): put the quality back
restoreQuality({ reload: false });

const reducer = new VocalReducer(unloads);
const view = new KaraokeView(() => entry.setPressed(false), reducer);
const toggle = () => {
	if (view.isOpen) view.close();
	else {
		entry.setPressed(true);
		view.open().catch((e) => trace.msg.err(`Failed to open karaoke view: ${e}`));
	}
};
const entry = mountEntryButton(unloads, toggle);
unloads.add(() => view.close({ force: true }));

// Keep the helper alive while TIDAL is open; it exits on its own after 10 idle minutes
const pingTimer = setInterval(() => {
	if (settings.aiStems && settings.helperDir) void ping();
}, 60_000);
unloads.add(() => clearInterval(pingTimer));

const onKey = (e: KeyboardEvent) => {
	if (e.ctrlKey && e.shiftKey && e.code === "KeyK") {
		e.preventDefault();
		toggle();
	}
};
document.addEventListener("keydown", onKey);
unloads.add(() => document.removeEventListener("keydown", onKey));

MediaItem.onMediaTransition(unloads, async (mediaItem) => {
	if (view.isOpen) await view.load(mediaItem);
});
