import type { LunaUnload } from "@luna/core";

const BUTTON_CLASS = "tidal-sing-entry";
const MIC_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>`;

/**
 * Keeps a microphone button next to TIDAL's play-queue button.
 * TIDAL re-renders the player bar, so the button is re-inserted when it goes missing.
 */
export function mountEntryButton(unloads: Set<LunaUnload>, onClick: () => void): { setPressed(pressed: boolean): void } {
	let pressed = false;

	const ensure = () => {
		if (document.querySelector(`button.${BUTTON_CLASS}`)) return;
		const queueBtn = document.querySelector<HTMLButtonElement>('[data-test="play-queue-button"]');
		if (!queueBtn?.parentElement) return;

		const btn = document.createElement("button");
		btn.type = "button";
		// Reuse TIDAL's own button classes so it matches the player bar
		btn.className = `${queueBtn.className} ${BUTTON_CLASS}`;
		btn.setAttribute("aria-label", "Karaoke (Ctrl+Shift+K)");
		btn.title = "Karaoke (Ctrl+Shift+K)";
		btn.setAttribute("aria-pressed", String(pressed));
		btn.innerHTML = MIC_ICON;
		btn.addEventListener("click", onClick);
		queueBtn.parentElement.insertBefore(btn, queueBtn);
	};

	ensure();
	const timer = setInterval(ensure, 1000);
	unloads.add(() => {
		clearInterval(timer);
		document.querySelectorAll(`button.${BUTTON_CLASS}`).forEach((b) => b.remove());
	});

	return {
		setPressed(value: boolean) {
			pressed = value;
			document.querySelector(`button.${BUTTON_CLASS}`)?.setAttribute("aria-pressed", String(value));
		},
	};
}
