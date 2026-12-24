import { describe, it, expect } from "@rstest/core";

import {
	getCenteredScroll, resizeDiagonal, resizeRange, resizeRect
} from "client/project/components/grid/resize";
import { MAX_SHEET_SIZE } from "shared/types/constants";

describe("Resizing sheets", () => {

	describe("Rectangular", () => {

		const values = [3, 9];

		it("Moves only the dragged side", () => {
			expect(resizeRange(16, 0, 5, values)).to.eql([0, 16]);
			expect(resizeRange(16, 1, 2.6, values)).to.eql([0, 19]);
			expect(resizeRange(16, 1, -3, values)).to.eql([0, 13]);
			expect(resizeRange(16, -1, -2, values)).to.eql([-2, 16]);
			expect(resizeRange(16, -1, 2, values)).to.eql([2, 16]);
			expect(resizeRange(16, -1, -0.2, values)).to.eql([0, 16]);
		});

		it("Keeps the objects inside", () => {
			expect(resizeRange(16, 1, -10, values)).to.eql([0, 9]);
			expect(resizeRange(16, -1, 10, values)).to.eql([3, 16]);

			// Those already outside only prevent the shrinking
			expect(resizeRange(16, 1, -5, [18])).to.eql([0, 16]);
			expect(resizeRange(16, 1, 1, [18])).to.eql([0, 17]);
			expect(resizeRange(16, -1, 5, [-2])).to.eql([0, 16]);
		});

		it("Keeps the size in range", () => {
			expect(resizeRange(16, 1, -20, [1])).to.eql([0, 4]);
			expect(resizeRange(16, -1, 20, [15])).to.eql([12, 16]);
			expect(resizeRange(16, 1, 1e5, [1])).to.eql([0, MAX_SHEET_SIZE]);
			expect(resizeRange(16, -1, -1e5, [1]))
				.to.eql([16 - MAX_SHEET_SIZE, 16]);
		});

		it("Changes both dimensions by the same amount at the corners", () => {
			const size = { width: 16, height: 12 };
			const points = [{ x: 3, y: 5 }, { x: 14, y: 6 }];
			const lowerLeft = { x: -1, y: -1 }, upperRight = { x: 1, y: 1 };

			expect(resizeRect(size, lowerLeft, { x: -3, y: -1 }, points))
				.to.eql({ left: -2, right: 16, bottom: -2, top: 12 });
			expect(resizeRect(size, upperRight, { x: 3, y: -3 }, points))
				.to.eql({ left: 0, right: 16, bottom: 0, top: 12 });

			// Both stop when one of them reaches the limit
			expect(resizeRect(size, lowerLeft, { x: 9, y: 9 }, points))
				.to.eql({ left: 3, right: 16, bottom: 3, top: 12 });
			expect(resizeRect(size, upperRight, { x: -9, y: -9 }, points))
				.to.eql({ left: 0, right: 14, bottom: 0, top: 10 });
		});
	});

	describe("Diagonal", () => {

		const center = [{ x: 8, y: 8 }];

		it("Moves all the corners by the same distance", () => {
			const v = { x: 2, y: -3 };
			expect(resizeDiagonal(16, { x: 1, y: 0 }, v, center)).to.equal(2);
			expect(resizeDiagonal(16, { x: -1, y: 0 }, v, center)).to.equal(-2);
			expect(resizeDiagonal(16, { x: 0, y: 1 }, v, center)).to.equal(-3);
			expect(resizeDiagonal(16, { x: 0, y: -1 }, v, center)).to.equal(3);
		});

		it("Keeps the objects inside", () => {
			const dir = { x: 1, y: 0 }, v = { x: -9, y: 0 };
			expect(resizeDiagonal(16, dir, v, [{ x: 5, y: 7 }])).to.equal(-4);
			expect(resizeDiagonal(16, dir, v, [{ x: 0, y: 8 }])).to.equal(0);
			expect(resizeDiagonal(16, dir, v, [{ x: 0, y: 0 }])).to.equal(0);

			// The corner (7,-1) of an odd sheet and the point next to it
			expect(resizeDiagonal(15, dir, v, [{ x: 7, y: 0 }])).to.equal(0);
			expect(resizeDiagonal(15, dir, v, [{ x: 7, y: 1 }])).to.equal(-1);
		});

		it("Keeps the size in range", () => {
			const dir = { x: 1, y: 0 };
			const shrink = { x: -9, y: 0 }, expand = { x: 1e5, y: 0 };
			expect(resizeDiagonal(16, dir, shrink, center)).to.equal(-5);
			expect(resizeDiagonal(15, dir, shrink, center)).to.equal(-4);
			expect(resizeDiagonal(16, dir, expand, center))
				.to.equal((MAX_SHEET_SIZE - 16) / 2);
		});
	});

	it("Keeps the center of the pane when the scale changes", () => {
		const center = { x: 300, y: 150 };
		const base = { x: 135, y: 865 };
		const from = { x: -50, y: 700, scale: 40 };
		const scale = 20;
		const scroll = getCenteredScroll(center, base, from, scale);

		// The position of the origin after that
		const x = base.x - scroll.x, y = base.y - scroll.y;
		expect((300 - x) / scale).to.equal((300 - from.x) / from.scale);
		expect((y - 150) / scale).to.equal((from.y - 150) / from.scale);
	});
});
