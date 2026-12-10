export const css = /* css */ `
#tidal-sing-overlay {
	position: fixed;
	inset: 0;
	z-index: 10000;
	display: flex;
	flex-direction: column;
	color: #fff;
	background: #0b0b0f;
	overflow: hidden;
	font-family: inherit;
	animation: ts-fade-in 220ms ease-out;
}
@keyframes ts-fade-in { from { opacity: 0; transform: scale(1.01); } to { opacity: 1; transform: none; } }

#tidal-sing-overlay .ts-bg {
	position: absolute;
	inset: -15%;
	width: 130%;
	height: 130%;
	transform: scale(1.1);
	animation: ts-drift 40s ease-in-out infinite alternate;
	will-change: transform;
	transition: opacity 600ms ease;
}
#tidal-sing-overlay .ts-vignette {
	position: absolute;
	inset: 0;
	background: radial-gradient(ellipse at center, rgba(0,0,0,0) 0%, rgba(0,0,0,0.45) 100%);
	pointer-events: none;
}
@keyframes ts-drift {
	from { transform: scale(1.1) rotate(0deg) translate(0, 0); }
	to { transform: scale(1.25) rotate(6deg) translate(-3%, 2%); }
}

#tidal-sing-overlay .ts-header {
	position: relative;
	display: flex;
	align-items: center;
	gap: 16px;
	padding: 28px 40px 0;
}
#tidal-sing-overlay .ts-cover {
	width: 56px;
	height: 56px;
	border-radius: 8px;
	object-fit: cover;
	box-shadow: 0 8px 24px rgba(0,0,0,0.4);
}
#tidal-sing-overlay .ts-meta { display: flex; flex-direction: column; min-width: 0; }
#tidal-sing-overlay .ts-title { font-size: 18px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#tidal-sing-overlay .ts-artist { font-size: 14px; opacity: 0.7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#tidal-sing-overlay .ts-spacer { flex: 1; }
#tidal-sing-overlay .ts-badge {
	font-size: 11px;
	letter-spacing: 0.06em;
	text-transform: uppercase;
	padding: 4px 8px;
	border-radius: 999px;
	background: rgba(255,255,255,0.12);
	opacity: 0.8;
}
#tidal-sing-overlay button.ts-btn {
	all: unset;
	cursor: pointer;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 36px;
	height: 36px;
	padding: 0 10px;
	border-radius: 999px;
	background: rgba(255,255,255,0.1);
	font-size: 14px;
	font-weight: 600;
	transition: background 120ms;
}
#tidal-sing-overlay button.ts-btn:hover { background: rgba(255,255,255,0.2); }
#tidal-sing-overlay button.ts-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

#tidal-sing-overlay .ts-lyrics {
	position: relative;
	flex: 1;
	overflow: hidden;
	-webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 22%, #000 70%, transparent 100%);
	mask-image: linear-gradient(to bottom, transparent 0%, #000 22%, #000 70%, transparent 100%);
}
#tidal-sing-overlay .ts-lyrics.ts-unsynced { overflow-y: auto; -webkit-mask-image: none; mask-image: none; }
#tidal-sing-overlay .ts-scroller {
	padding: 0 8vw;
	transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1);
	will-change: transform;
}
#tidal-sing-overlay .ts-unsynced .ts-scroller { padding: 40px 8vw 120px; transition: none; }

#tidal-sing-overlay .ts-line {
	font-size: clamp(28px, 4.2vw, 64px);
	font-weight: 800;
	line-height: 1.18;
	letter-spacing: -0.01em;
	margin: 0.42em 0;
	color: #fff;
	opacity: 0.3;
	transform-origin: left center;
	transform: scale(0.94);
	transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms;
	cursor: pointer;
}
#tidal-sing-overlay [dir="rtl"] .ts-line { transform-origin: right center; }
#tidal-sing-overlay .ts-line.ts-past { opacity: 0.4; }
#tidal-sing-overlay .ts-line.ts-near { opacity: 0.45; }
#tidal-sing-overlay .ts-line:hover { opacity: 0.6; }
#tidal-sing-overlay .ts-line.ts-active { transform: none; opacity: 1; }
#tidal-sing-overlay .ts-unsynced .ts-line { transform: none; opacity: 0.85; cursor: default; font-size: clamp(22px, 2.6vw, 40px); }
#tidal-sing-overlay .ts-line.ts-break { font-size: clamp(22px, 3vw, 44px); letter-spacing: 0.3em; }

#tidal-sing-overlay .ts-word {
	--p: 0;
	display: inline-block;
	margin-right: 0.26em;
	background-image: linear-gradient(90deg, #fff calc(var(--p) * 100% - 6%), rgba(255,255,255,0.38) calc(var(--p) * 100% + 6%));
	background-size: 100% 100%;
	-webkit-background-clip: text;
	background-clip: text;
	-webkit-text-fill-color: transparent;
	transform: translateY(calc((1 - var(--p)) * 0.02em));
}
#tidal-sing-overlay .ts-line:not(.ts-active) .ts-word { -webkit-text-fill-color: currentColor; background-image: none; transform: none; }
#tidal-sing-overlay .ts-line.ts-active:not(:has(.ts-word)) { color: rgba(255,255,255,0.95); }
#tidal-sing-overlay .ts-line.ts-active .ts-word.ts-done { text-shadow: 0 0 18px rgba(255,255,255,0.25); }

#tidal-sing-overlay .ts-empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 22px;
	opacity: 0.7;
	text-align: center;
	padding: 0 24px;
}

#tidal-sing-overlay .ts-seek {
	position: relative;
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 0 40px 14px;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
}
#tidal-sing-overlay .ts-time { min-width: 38px; opacity: 0.7; }
#tidal-sing-overlay .ts-seek .ts-time:last-child { text-align: right; }
#tidal-sing-overlay input.ts-seekbar {
	flex: 1;
	-webkit-appearance: none;
	appearance: none;
	height: 18px;
	margin: 0;
	background: transparent;
	cursor: pointer;
	--p: 0;
}
#tidal-sing-overlay input.ts-seekbar::-webkit-slider-runnable-track {
	height: 4px;
	border-radius: 2px;
	background: linear-gradient(to right, rgba(255,255,255,0.9) calc(var(--p) * 100%), rgba(255,255,255,0.2) calc(var(--p) * 100%));
	transition: height 0.12s;
}
#tidal-sing-overlay input.ts-seekbar:hover::-webkit-slider-runnable-track { height: 6px; }
#tidal-sing-overlay input.ts-seekbar::-webkit-slider-thumb {
	-webkit-appearance: none;
	width: 12px;
	height: 12px;
	margin-top: -4px;
	border-radius: 50%;
	background: #fff;
	opacity: 0;
	transition: opacity 0.12s;
}
#tidal-sing-overlay input.ts-seekbar:hover::-webkit-slider-thumb,
#tidal-sing-overlay input.ts-seekbar:active::-webkit-slider-thumb { opacity: 1; margin-top: -3px; }
#tidal-sing-overlay .ts-footer {
	position: relative;
	display: flex;
	align-items: center;
	gap: 16px;
	padding: 0 40px 28px;
	font-size: 13px;
	flex-wrap: wrap;
	row-gap: 10px;
}
/* Narrow windows: drop the hint (the shortcuts are in its tooltip and the buttons' tooltips) */
@media (max-width: 900px) {
	#tidal-sing-overlay .ts-hint { display: none; }
	#tidal-sing-overlay .ts-header, #tidal-sing-overlay .ts-footer { padding-left: 20px; padding-right: 20px; }
	#tidal-sing-overlay .ts-seek { padding-left: 20px; padding-right: 20px; }
	#tidal-sing-overlay .ts-lane { margin-left: 20px; margin-right: 20px; }
	#tidal-sing-overlay input.ts-slider { width: 120px; }
}
#tidal-sing-overlay .ts-footer .ts-spacer { flex: 1; }
#tidal-sing-overlay .ts-sync { display: flex; align-items: center; gap: 10px; }
#tidal-sing-overlay .ts-vocals { display: flex; align-items: center; gap: 12px; cursor: default; }
#tidal-sing-overlay .ts-vocal-label { font-weight: 600; opacity: 0.85; }
#tidal-sing-overlay .ts-vocal-value { min-width: 40px; opacity: 0.8; font-variant-numeric: tabular-nums; }
#tidal-sing-overlay .ts-audio-status { opacity: 0.6; font-style: italic; }
#tidal-sing-overlay input.ts-slider {
	--v: 0;
	-webkit-appearance: none;
	appearance: none;
	width: 180px;
	height: 6px;
	border-radius: 999px;
	background: linear-gradient(90deg, #fff calc(var(--v) * 100%), rgba(255,255,255,0.2) calc(var(--v) * 100%));
	cursor: pointer;
	outline: none;
}
#tidal-sing-overlay input.ts-slider::-webkit-slider-thumb {
	-webkit-appearance: none;
	width: 16px;
	height: 16px;
	border-radius: 50%;
	background: #fff;
	box-shadow: 0 2px 8px rgba(0,0,0,0.4);
}
#tidal-sing-overlay input.ts-slider:focus-visible { outline: 2px solid #fff; outline-offset: 4px; }
#tidal-sing-overlay button.ts-offset {
	all: unset;
	cursor: pointer;
	min-width: 112px;
	text-align: center;
	opacity: 0.8;
	font-variant-numeric: tabular-nums;
}
#tidal-sing-overlay button.ts-offset:hover { opacity: 1; text-decoration: underline; }
#tidal-sing-overlay button.ts-offset:focus-visible { outline: 2px solid #fff; outline-offset: 4px; border-radius: 4px; }
#tidal-sing-overlay .ts-transport { display: flex; align-items: center; gap: 6px; margin-right: 6px; }
#tidal-sing-overlay button.ts-btn.ts-icon { min-width: 0; width: 36px; padding: 0; background: transparent; }
#tidal-sing-overlay button.ts-btn.ts-icon:hover { background: rgba(255,255,255,0.14); }
#tidal-sing-overlay button.ts-btn.ts-icon svg { width: 20px; height: 20px; }
#tidal-sing-overlay .ts-transport button.ts-btn.ts-icon:nth-child(2) { width: 44px; height: 44px; background: #fff; color: #111; }
#tidal-sing-overlay .ts-transport button.ts-btn.ts-icon:nth-child(2):hover { background: #e6e6e6; }
#tidal-sing-overlay .ts-transport button.ts-btn.ts-icon:nth-child(2) svg { width: 22px; height: 22px; }
#tidal-sing-overlay .ts-hint { opacity: 0.45; }

#tidal-sing-overlay .ts-ai {
	font-size: 12px;
	font-weight: 700;
	padding: 4px 10px;
	border-radius: 999px;
	background: rgba(255,255,255,0.1);
	white-space: nowrap;
	cursor: default;
}
#tidal-sing-overlay .ts-ai[data-state="working"] { opacity: 0.75; animation: ts-breathe 1.6s ease-in-out infinite; }
#tidal-sing-overlay .ts-ai[data-state="ready"] { background: linear-gradient(135deg, #7c5cff, #3ec6ff); color: #fff; }
#tidal-sing-overlay .ts-ai[data-state="error"] { background: rgba(255,122,122,0.2); color: #ffb3b3; }
@keyframes ts-breathe { 50% { opacity: 0.45; } }

/* Singing: toggles, score, pitch lane, ratings, dialogs */
#tidal-sing-overlay button.ts-toggle.ts-on { background: rgba(255,255,255,0.92); color: #111; }
#tidal-sing-overlay button.ts-rec.ts-on { background: #ff4d5e; color: #fff; animation: ts-pulse 1.6s ease-in-out infinite; }
@keyframes ts-pulse { 50% { box-shadow: 0 0 0 6px rgba(255,77,94,0.25); } }
#tidal-sing-overlay button.ts-btn[disabled] { opacity: 0.5; cursor: default; }
#tidal-sing-overlay button.ts-primary { background: #fff; color: #111; }
#tidal-sing-overlay button.ts-primary:hover { background: #e6e6e6; }
#tidal-sing-overlay button.ts-danger:hover { background: rgba(255,77,94,0.35); }

#tidal-sing-overlay .ts-score { display: flex; flex-direction: column; align-items: flex-end; margin-right: 8px; line-height: 1.1; }
#tidal-sing-overlay .ts-score-num { font-size: 30px; font-weight: 800; font-variant-numeric: tabular-nums; }
#tidal-sing-overlay .ts-score-label { font-size: 12px; opacity: 0.65; }

#tidal-sing-overlay [hidden] { display: none !important; }
#tidal-sing-overlay .ts-lane {
	position: relative;
	display: block;
	height: 96px;
	margin: 0 40px 14px;
	border-radius: 12px;
	background: rgba(0,0,0,0.22);
}

#tidal-sing-overlay .ts-rating {
	position: absolute;
	right: 8vw;
	top: 34%;
	font-size: clamp(24px, 3vw, 44px);
	font-weight: 900;
	letter-spacing: 0.02em;
	text-shadow: 0 4px 24px rgba(0,0,0,0.5);
	opacity: 0;
	transform: translateY(10px) scale(0.9);
	transition: opacity 180ms, transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
	pointer-events: none;
}
#tidal-sing-overlay .ts-rating.ts-show { opacity: 1; transform: none; }

#tidal-sing-overlay .ts-take, #tidal-sing-overlay .ts-results {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(0,0,0,0.45);
	animation: ts-fade-in 200ms ease-out;
	z-index: 2;
}
#tidal-sing-overlay .ts-card {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	min-width: 360px;
	max-width: 560px;
	padding: 28px 32px;
	border-radius: 20px;
	background: rgba(24,24,30,0.92);
	box-shadow: 0 24px 80px rgba(0,0,0,0.5);
	text-align: center;
}
#tidal-sing-overlay .ts-card-title { font-size: 22px; font-weight: 800; }
#tidal-sing-overlay .ts-card-sub { font-size: 14px; opacity: 0.7; word-break: break-word; }
#tidal-sing-overlay .ts-card audio { width: 100%; }
#tidal-sing-overlay .ts-card-actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; margin-top: 6px; }
#tidal-sing-overlay .ts-big-grade { font-size: 96px; font-weight: 900; line-height: 1; background: linear-gradient(135deg, #fff, #9be7ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }

/* Player-bar entry button */
button.tidal-sing-entry svg { width: 20px; height: 20px; }
button.tidal-sing-entry[aria-pressed="true"] { color: var(--wave-color-solid-accent-fill, #33ffee); }
`;
