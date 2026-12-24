import { beforeEach, describe, expect, it } from "@rstest/core";

import { getFrameRate, recordFrame, resetFrameRate } from "app/utils/frameRateUtility";

const SAMPLE_SIZE = 60;

function record(ms: number, count: number): void {
	for(let i = 0; i < count; i++) recordFrame(ms);
}

describe("Frame rate", () => {

	beforeEach(resetFrameRate);

	it("Is unknown until there are enough frames", () => {
		record(20, SAMPLE_SIZE - 1);
		expect(getFrameRate()).to.equal(undefined);
		record(20, 1);
		expect(getFrameRate()).to.equal(50);
	});

	it("Ignores occasional slow frames", () => {
		record(20, SAMPLE_SIZE - 10);
		record(500, 10);
		expect(getFrameRate()).to.equal(50);
	});

	it("Reflects consistently slow frames", () => {
		record(20, SAMPLE_SIZE);
		record(200, SAMPLE_SIZE);
		expect(getFrameRate()).to.equal(5);
	});

	it("Ignores pauses", () => {
		// Such as when the page is hidden.
		record(200, SAMPLE_SIZE - 1);
		record(60000, 1);
		expect(getFrameRate()).to.equal(undefined);
	});

});
