import { describe, it, expect } from "@rstest/core";

import { mixColor, toHex } from "shared/utils/color";

describe("Color utility", () => {

	it("Formats colors as hex strings", () => {
		expect(toHex(0x00ff80)).to.equal("#00ff80");
	});

	it("Mixes colors channel by channel", () => {
		expect(mixColor(0x000000, 0xffffff, 0.5)).to.equal(0x808080);
		expect(mixColor(0xdc3545, 0x000000, 0.5)).to.equal(0x6e1b23);
		expect(mixColor(0x123456, 0xabcdef, 0)).to.equal(0x123456);
		expect(mixColor(0x123456, 0xabcdef, 1)).to.equal(0xabcdef);
	});

});
