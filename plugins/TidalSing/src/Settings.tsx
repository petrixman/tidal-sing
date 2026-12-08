import React from "react";

import { LunaNumberSetting, LunaSettings, LunaSwitchSetting } from "@luna/ui";

import { settings } from "./storage";

export const Settings = () => {
	const [offsetMs, setOffsetMs] = React.useState(settings.offsetMs);
	const [useLrclib, setUseLrclib] = React.useState(settings.useLrclib);
	const [estimateWords, setEstimateWords] = React.useState(settings.estimateWords);

	return (
		<LunaSettings>
			<LunaNumberSetting
				title="Lyrics sync offset (ms)"
				desc="Positive shows lyrics earlier, negative later. Also adjustable in the karaoke view with [ and ]."
				value={offsetMs}
				min={-5000}
				max={5000}
				onNumber={(n: number) => {
					settings.offsetMs = n;
					setOffsetMs(n);
				}}
			/>
			<LunaSwitchSetting
				title="Use LRCLIB as fallback"
				desc="Look up lyrics on lrclib.net when TIDAL has no synced lyrics for a track."
				checked={useLrclib}
				onChange={(_: unknown, checked?: boolean) => {
					settings.useLrclib = !!checked;
					setUseLrclib(!!checked);
				}}
			/>
			<LunaSwitchSetting
				title="Word-by-word highlight"
				desc="Estimate word timings when the lyrics only have line timings. Reopen the karaoke view to apply."
				checked={estimateWords}
				onChange={(_: unknown, checked?: boolean) => {
					settings.estimateWords = !!checked;
					setEstimateWords(!!checked);
				}}
			/>
		</LunaSettings>
	);
};
