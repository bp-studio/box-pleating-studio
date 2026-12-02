/** The number of recent frames considered. */
const SAMPLE_SIZE = 60;

/**
 * Frames longer than this are pauses (such as when the page is hidden) rather
 * than slow rendering, and are ignored.
 */
const MAX_FRAME_TIME = 1000;

const MS_PER_SECOND = 1000;

const frameTimes: number[] = [];

/** Record the time (in milliseconds) taken by a frame. */
export function recordFrame(ms: number): void {
	if(ms <= 0 || ms > MAX_FRAME_TIME) return;
	frameTimes.push(ms);
	if(frameTimes.length > SAMPLE_SIZE) frameTimes.shift();
}

/**
 * The typical frame rate of the recent frames, or `undefined` if there are not
 * enough frames yet. The median is used, so that occasional slow frames (such
 * as those that apply large updates) do not matter.
 */
export function getFrameRate(): number | undefined {
	if(frameTimes.length < SAMPLE_SIZE) return undefined;
	const sorted = [...frameTimes].sort((a, b) => a - b);
	return MS_PER_SECOND / sorted[SAMPLE_SIZE >> 1];
}

/** Clear the records, for testing. */
export function resetFrameRate(): void {
	frameTimes.length = 0;
}
