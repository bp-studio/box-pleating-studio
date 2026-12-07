// For Chrome < 70

//=================================================================
/**
 * {@link Array.prototype.sort} is required to be stable since ES2019. Before
 * V8 7.0, it is unstable for arrays of more than 10 elements, which breaks
 * Pixi, as the initialization order of its systems relies on the stability.
 *
 * The sorting is still done by the native method (passed in as `sort`),
 * using the original indices as tie-breakers.
 */
//=================================================================
export function stableSort<T>(
	array: T[], sort: T[]["sort"], compare: (a: T, b: T) => number = compareString
): T[] {
	const entries: [T, number][] = [];
	let undefinedCount = 0;
	// forEach() skips the holes.
	array.forEach((value, i) => {
		if(value === undefined) undefinedCount++;
		else entries.push([value, i]);
	});
	(sort as unknown as [T, number][]["sort"]).call(
		entries, (a, b) => compare(a[0], b[0]) || a[1] - b[1]
	);

	// Sorted values come first, then `undefined`s, and then the holes.
	const length = array.length;
	let i = 0;
	for(const entry of entries) array[i++] = entry[0];
	while(undefinedCount--) array[i++] = undefined as T;
	while(i < length) delete array[i++];
	return array;
}

/** The default comparison of {@link Array.prototype.sort}. */
function compareString(a: unknown, b: unknown): number {
	const x = String(a), y = String(b);
	if(x === y) return 0;
	return x < y ? -1 : 1;
}

/**
 * V8 uses insertion sort (which is stable) up to 10 elements,
 * so we need more than that for testing.
 */
const HALF = 10;

/** Sorts by parity and checks if the original order is preserved. */
function isStable(): boolean {
	const sorted = Array.from({ length: HALF * 2 }, (_, i) => i)
		.sort((a, b) => a % 2 - b % 2);
	// Ascending within each parity
	return sorted.every((v, i) => i % HALF === 0 || v > sorted[i - 1]);
}

/* istanbul ignore next: polyfill */
if(!isStable()) {
	const nativeSort = Array.prototype.sort;
	Object.defineProperty(Array.prototype, "sort", {
		enumerable: false,
		configurable: true,
		writable: true,
		value<T>(this: T[], compare?: (a: T, b: T) => number) {
			return stableSort(this, nativeSort as T[]["sort"], compare);
		},
	});
}
