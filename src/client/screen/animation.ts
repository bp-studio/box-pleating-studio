import type { Container } from "pixi.js";

/** How long the target stays before fading out. */
const FADE_DELAY = 1000;
const FADE_DURATION = 300;

/** The power of the ease-out function. */
const EASE_POWER = 3;

/** The progress of an animation, between 0 and 1. */
export function progress(
	now: number, start: number, duration: number
): number {
	return Math.min(Math.max((now - start) / duration, 0), 1);
}

/** The ease-out cubic function. */
export function easeOut(t: number): number {
	return 1 - (1 - t) ** EASE_POWER;
}

/**
 * Creates a function that shows the target for a moment and then fades it out.
 */
export function useFlash(target: Container): Action {
	let timer: number | undefined;
	return () => {
		target.alpha = 1;
		clearTimeout(timer);
		timer = setTimeout(() => {
			const start = performance.now();
			const fade = (now: number): void => {
				if(timer !== undefined) return; // Flashed again
				const t = progress(now, start, FADE_DURATION);
				target.alpha = 1 - t;
				if(t < 1) requestAnimationFrame(fade);
			};
			timer = undefined;
			requestAnimationFrame(fade);
		}, FADE_DELAY);
	};
}
