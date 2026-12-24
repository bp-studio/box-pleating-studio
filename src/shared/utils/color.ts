/* eslint-disable @typescript-eslint/no-magic-numbers */

export function toHex(color: number): string {
	return "#" + color.toString(16).padStart(6, "0");
}

/**
 * Mix two RGB colors channel by channel, where `ratio` is the weight of `b`
 * (so 0 gives `a` and 1 gives `b`).
 */
export function mixColor(a: number, b: number, ratio: number): number {
	let result = 0;
	for(let shift = 16; shift >= 0; shift -= 8) {
		const ca = a >> shift & 0xff, cb = b >> shift & 0xff;
		result |= Math.round(ca + (cb - ca) * ratio) << shift;
	}
	return result;
}
