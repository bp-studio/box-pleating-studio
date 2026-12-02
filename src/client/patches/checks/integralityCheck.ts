import type { JDesign, JProject, JSheet } from "shared/json";

/**
 * BP Studio has never allowed non-integral edge lengths, flap positions and
 * sizes, or sheet sizes, so a file containing such values must have been
 * produced or modified by some other means. We reject it as corrupted, since
 * the Core assumes integral inputs, and could even fall into infinite loops
 * otherwise (for example, the half-integral gadgets get non-integral overlaps).
 */
export default function $process(proj: Pseudo<JProject>): boolean {
	const design = proj.design as JDesign;
	const values = [
		...design.tree.edges.map(e => e.length),
		...design.layout.flaps.flatMap(f => [f.x, f.y, f.width, f.height]),
		...sheetValues(design.tree.sheet),
		...sheetValues(design.layout.sheet),
	];
	if(!values.every(Number.isSafeInteger)) {
		throw new Error("Non-integral values");
	}
	return false;
}

function sheetValues(sheet: JSheet | undefined): number[] {
	return sheet ? [sheet.width, sheet.height] : [];
}
