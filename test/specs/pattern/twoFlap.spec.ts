import { describe, it, expect } from "@rstest/core";

import { expectRepo, generateFromFlaps } from "./util";

describe("Two flap patterns", () => {

	it("Finds universal GPS patterns", () => {
		for(const [a, b] of TWO_PERMUTATION) {
			generateFromFlaps([
				{ id: a, x: 0, y: 0, radius: 6 },
				{ id: b, x: 11, y: 5, radius: 6 },
			]);
			const device = expectRepo("1,2", 1, 2, 1)[0];
			expect(device.$gadgets.length).to.equal(1);
			const gadget = device.$gadgets[0];
			expect(gadget.pieces.length).to.equal(2, "Universal GPS has two pieces");
			expect(gadget.$slack.value).to.include(0.25);
		}
	});

	it("Finds universal GPS patterns of large prime overlaps efficiently", () => {
		// The overlap is 2927 x 2927, where 2927 is a prime, so the pieces
		// fit only if the overlap is scaled up by thousands. Trying the scales
		// one by one would take minutes.
		generateFromFlaps([
			{ id: 1, x: 0, y: 0, radius: 1 },
			{ id: 2, x: 7072, y: 7072, radius: 9998 },
		]);
		const device = expectRepo("1,2", 1, 2, 1)[0];
		expect(device.$gadgets[0].pieces.length).to.equal(2, "Universal GPS has two pieces");
	});

	it("Find double relay patterns", () => {
		for(const [a, b] of TWO_PERMUTATION) {
			generateFromFlaps([
				{ id: a, x: 0, y: 0, radius: 8 },
				{ id: b, x: 10, y: 7, radius: 4 },
			]);
			expectRepo("1,2", 4, 1, 2);
		}

		for(const [a, b] of TWO_PERMUTATION) {
			generateFromFlaps([
				{ id: a, x: 0, y: 0, radius: 8 },
				{ id: b, x: 7, y: 10, radius: 4 },
			]);
			expectRepo("1,2", 4, 1, 2);
		}
	});

});

const TWO_PERMUTATION = [
	[1, 2],
	[2, 1],
];
