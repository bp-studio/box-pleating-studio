import { describe, it, expect } from "@rstest/core";

import {
	countTipsOutside, pointsInConvex, resizeFlap, squareOverlapsConvex
} from "client/project/components/grid/constrain";

import type { FlapGeometry } from "client/project/components/grid/constrain";

const START: FlapGeometry = { x: 4, y: 4, width: 2, height: 1, radius: 2 };

const SIZE = 10;

const LIMITS = { radius: 10, size: 10 };

function inSheet(p: IPoint): boolean {
	return p.x >= 0 && p.y >= 0 && p.x <= SIZE && p.y <= SIZE;
}

/** Same rule as dragging: at most one tip outside the sheet. */
function isValid(g: FlapGeometry): boolean {
	return countTipsOutside(g, g.width, g.height, inSheet) <= 1;
}

function resize(
	dx: number, dy: number, v: IPoint, radius = 100, size = 100
): FlapGeometry {
	return resizeFlap(START, { x: dx, y: dy }, v, { radius, size }, isValid);
}

/** The hinge rectangle. */
function bounds(g: FlapGeometry): number[] {
	const { x, y, width: w, height: h, radius: r } = g;
	return [x - r, x + w + r, y - r, y + h + r];
}

describe("Resizing flaps", () => {

	it("Changes the width keeping the opposite side", () => {
		const east = resize(1, 0, { x: 1.6, y: 5 });
		expect(east).to.deep.equal({ ...START, width: 4 });

		const west = resize(-1, 0, { x: -3, y: 0 });
		expect(west).to.deep.equal({ ...START, x: 1, width: 5 });
		expect(bounds(west)[1]).to.equal(bounds(START)[1]);
	});

	it("Changes the height keeping the opposite side", () => {
		const north = resize(0, 1, { x: 7, y: 2 });
		expect(north).to.deep.equal({ ...START, height: 3 });

		const south = resize(0, -1, { x: 0, y: 1 });
		expect(south).to.deep.equal({ ...START, y: 5, height: 0 });
		expect(bounds(south)[3]).to.equal(bounds(START)[3]);
	});

	it("Does not go below zero size", () => {
		expect(resize(1, 0, { x: -10, y: 0 }).width).to.equal(0);
		const west = resize(-1, 0, { x: 10, y: 0 });
		expect(west).to.deep.equal({ ...START, x: 6, width: 0 });
	});

	it("Changes the radius keeping the location", () => {
		// The corner follows the pointer, and the location stays.
		const ne = resize(1, 1, { x: 1, y: 1 });
		expect(ne).to.deep.equal({ ...START, radius: 3 });
		expect(bounds(ne)[1]).to.equal(bounds(START)[1] + 1);
		expect(bounds(ne)[3]).to.equal(bounds(START)[3] + 1);

		const sw = resize(-1, -1, { x: -2, y: -2 });
		expect(sw).to.deep.equal({ ...START, radius: 4 });
		expect(bounds(sw)[0]).to.equal(bounds(START)[0] - 2);

		// Projected onto the diagonal
		expect(resize(1, -1, { x: 2, y: 0 }).radius).to.equal(3);
		expect(resize(-1, 1, { x: -2, y: 0 }).radius).to.equal(3);
		expect(resize(1, 1, { x: 0.9, y: 0.9 }).radius).to.equal(3);
		expect(resize(1, 1, { x: 0.4, y: 0.4 }).radius).to.equal(2);
		expect(resize(-1, -1, { x: 1, y: 1 }).radius).to.equal(1);
	});

	it("Keeps the radius in range", () => {
		expect(resize(1, 1, { x: -10, y: -10 }).radius).to.equal(1);
		expect(resize(1, 1, { x: 4, y: 4 }, 3).radius).to.equal(3);

		// A radius already beyond the limit is kept.
		expect(resize(1, 1, { x: 4, y: 4 }, 1).radius).to.equal(2);
	});

	it("Keeps the width and the height in range", () => {
		expect(resize(1, 0, { x: 3, y: 0 }, 100, 3).width).to.equal(3);
		const west = resize(-1, 0, { x: -3, y: 0 }, 100, 3);
		expect(west).to.deep.equal({ ...START, x: 3, width: 3 });
		expect(resize(0, 1, { x: 0, y: 3 }, 100, 3).height).to.equal(3);

		// A size already beyond the limit is kept, but can still shrink.
		expect(resize(1, 0, { x: 3, y: 0 }, 100, 1).width).to.equal(2);
		expect(resize(1, 0, { x: -1, y: 0 }, 100, 1).width).to.equal(1);
	});

	it("Stays within the sheet", () => {
		// Two tips would go beyond the right side.
		const east = resize(1, 0, { x: 10, y: 0 });
		expect(east).to.deep.equal({ ...START, width: 6 });

		const west = resize(-1, 0, { x: -10, y: 0 });
		expect(west).to.deep.equal({ ...START, x: 0, width: 6 });
	});

	it("Stays put if nothing works", () => {
		const outside: FlapGeometry =
			{ x: 20, y: 20, width: 1, height: 1, radius: 1 };
		const result = resizeFlap(
			outside, { x: 1, y: 0 }, { x: 3, y: 0 }, LIMITS, isValid
		);
		expect(result).to.equal(outside);
	});
});

describe("Showing resize handles", () => {

	const rect = [
		{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 },
	];
	const diamond = [
		{ x: 2, y: 0 }, { x: 4, y: 2 }, { x: 2, y: 4 }, { x: 0, y: 2 },
	];

	it("Detects squares outside a rectangular sheet", () => {
		expect(squareOverlapsConvex({ x: 2, y: 2 }, 0.1, rect)).to.be.true;
		expect(squareOverlapsConvex({ x: 4.05, y: 2 }, 0.1, rect)).to.be.true;
		expect(squareOverlapsConvex({ x: 4.2, y: 2 }, 0.1, rect)).to.be.false;
		expect(squareOverlapsConvex({ x: -0.2, y: 5 }, 0.1, rect)).to.be.false;
	});

	it("Detects squares outside a diagonal sheet", () => {
		expect(squareOverlapsConvex({ x: 2, y: 2 }, 0.1, diamond)).to.be.true;
		// Inside the bounding box, but beyond the slanted side
		expect(squareOverlapsConvex({ x: 0.5, y: 0.5 }, 0.1, diamond))
			.to.be.false;
		expect(squareOverlapsConvex({ x: 0.9, y: 0.9 }, 0.2, diamond))
			.to.be.true;
	});

	it("Detects quadrants inside the sheet", () => {
		// A quadrant filling the whole sheet counts as inside.
		expect(pointsInConvex(rect, rect)).to.be.true;
		expect(pointsInConvex([{ x: 1, y: 1 }, { x: 4, y: 3 }], rect))
			.to.be.true;
		expect(pointsInConvex([{ x: 1, y: 1 }, { x: 4.1, y: 3 }], rect))
			.to.be.false;
		expect(pointsInConvex([{ x: 2, y: 0 }, { x: 2, y: 2 }], diamond))
			.to.be.true;
		expect(pointsInConvex([{ x: 0.5, y: 0.5 }], diamond)).to.be.false;
	});
});
