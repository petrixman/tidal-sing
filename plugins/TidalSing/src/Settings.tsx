import React from "react";

import { LunaNumberSetting, LunaSettings, LunaSwitchSetting, LunaTextSetting } from "@luna/ui";

import { settings } from "./storage";

export const Settings = () => {
	const [offsetMs, setOffsetMs] = React.useState(settings.offsetMs);
	const [useLrclib, setUseLrclib] = React.useState(settings.useLrclib);
	const [estimateWords, setEstimateWords] = React.useState(settings.estimateWords);
	const [micMonitor, setMicMonitor] = React.useState(settings.micMonitor);
	const [aiStems, setAiStems] = React.useState(settings.aiStems);
	const [helperDir, setHelperDir] = React.useState(settings.helperDir);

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
			<LunaSwitchSetting
				title="Hear yourself"
				desc="Play your microphone through your headphones while singing. Use headphones, or it will feed back."
				checked={micMonitor}
				onChange={(_: unknown, checked?: boolean) => {
					settings.micMonitor = !!checked;
					setMicMonitor(!!checked);
				}}
			/>
			<LunaSwitchSetting
				title="AI vocal separation"
				desc="Split each song into vocals and instrumental with an AI model running in the TIDAL Sing helper. Much cleaner than the basic remover. New songs take about half their length to process."
				checked={aiStems}
				onChange={(_: unknown, checked?: boolean) => {
					settings.aiStems = !!checked;
					setAiStems(!!checked);
				}}
			/>
			<LunaTextSetting
				title="Helper folder"
				desc="The folder containing tidal_sing_helper.py (the repo's helper folder, after running install.ps1). The plugin starts the helper when it's needed."
				value={helperDir}
				onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
					settings.helperDir = e.target.value.trim();
					setHelperDir(e.target.value);
				}}
			/>
		</LunaSettings>
	);
};
