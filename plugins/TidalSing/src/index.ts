import { LunaUnload, Tracer } from "@luna/core";
import { MediaItem, redux } from "@luna/lib";

import { runSpike } from "./spike";

export const { trace } = Tracer("[TidalSing]");

// Functions in unloads are called when the plugin is unloaded.
export const unloads = new Set<LunaUnload>();

// M0 feasibility spike: logs how TIDAL plays audio and exposes playback/lyrics.
// Remove once the gate decision in the plan is made.
runSpike(unloads, trace);

MediaItem.onMediaTransition(unloads, async (mediaItem) => {
	trace.msg.log(`Now playing: ${await mediaItem.title()}`);
});

// Keep redux referenced so the import is not tree-shaken during the spike.
void redux;
