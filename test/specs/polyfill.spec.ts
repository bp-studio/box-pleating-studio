import { describe, it, expect } from "@rstest/core";

import { stableSort } from "shared/polyfill/stableSort";
import { toReversed } from "shared/polyfill/toReversed";
import { flatMap } from "shared/polyfill/flatMap";
import { matchAll } from "shared/polyfill/matchAll";
import { allSettled } from "shared/polyfill/allSettled";

describe("Polyfill", () => {

	describe("toReversed", () => {
		it("Reverses an array", () => {
			const arr = [1, 2, 3, 4];
			expect(toReversed(arr)).to.eql(arr.toReversed());
		});
	});

	describe("stableSort", () => {
		/**
		 * An unstable sort which reverses equal elements,
		 * simulating the behavior of old V8.
		 */
		function unstable<T>(this: T[], compare: (a: T, b: T) => number): T[] {
			return this.reverse().sort(compare);
		}

		it("Preserves the order of equal elements", () => {
			const arr = Array.from(
				{ length: 30 },
				(_, i) => ({ key: i % 3, i })
			);
			const compare = (a: { key: number }, b: { key: number }): number =>
				a.key - b.key;
			const expected = [...arr].sort(compare);
			expect(stableSort(arr, unstable, compare)).to.eql(expected);
		});

		it("Sorts in the same way as the native one", () => {
			// With holes and undefined
			// eslint-disable-next-line no-sparse-arrays
			const create = (): unknown[] => [10, undefined, 9, , 1, "b", "a", 1];
			const result = stableSort(create(), Array.prototype.sort);
			const native = create().sort();
			expect(result).to.eql(native);
			expect(Object.keys(result)).to.eql(Object.keys(native));
		});
	});

	describe("flatMap", () => {
		it("Flattens an array", () => {
			const arr = [[1], [2], [3], 4];
			const result = flatMap(arr, v => v, arr);
			expect(result).to.eql(arr.flatMap(v => v));
		});
	});

	describe("matchAll", () => {
		/** The results of the polyfill and the native one, in plain objects. */
		function results(str: string, regexp: RegExp | string): unknown[] {
			const plain = (matches: Iterable<RegExpExecArray>): unknown =>
				[...matches].map(m => ({ match: [...m], index: m.index }));
			// The native one does the same conversion for strings,
			// but it is not declared in the TypeScript lib.
			const native = typeof regexp == "string" ? new RegExp(regexp, "g") : regexp;
			return [plain(matchAll(str, regexp)), plain(str.matchAll(native))];
		}

		it("Iterates all matches with capture groups", () => {
			const str = "uniform sampler2D a; uniform samplerCube b;";
			const [result, native] = results(str, /uniform (\w+) (\w+);/g);
			expect(result).to.eql(native);
		});

		it("Supports string patterns", () => {
			const [result, native] = results("a.b.c", ".");
			expect(result).to.eql(native);
		});

		it("Handles empty matches", () => {
			const [result, native] = results("abc", /x*/g);
			expect(result).to.eql(native);
			const [unicode, nativeUnicode] = results("a😀b", /(?:)/gu);
			expect(unicode).to.eql(nativeUnicode);
		});

		it("Does not change the lastIndex of the original RegExp", () => {
			const regexp = /a/g;
			regexp.lastIndex = 1;
			const [result, native] = results("aaa", regexp);
			expect(result).to.eql(native);
			expect(regexp.lastIndex).to.equal(1);
		});

		it("Throws for non-global RegExp", () => {
			expect(() => [...matchAll("a", /a/)]).toThrow(TypeError);
		});
	});

	describe("allSettled", () => {
		it("Settles all values", async () => {
			const values = [Promise.resolve(1), Promise.reject(new Error("x")), 3];
			const result = await allSettled(values);
			expect(result).to.eql(await Promise.allSettled(values));
		});
	});

});
