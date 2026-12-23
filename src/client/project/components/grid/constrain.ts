/* istanbul ignore file: difficult to cover */

// We put these functions here to manage module dependencies.

type ConstrainFunc = Func<IPoint, IPoint>;

export function constrainVertex(
	constrain: ConstrainFunc, location: IPoint, v: IPoint
): IPoint {
	return fixVector(constrain, location, v);
}

export function constrainFlap(
	constrain: ConstrainFunc, location: IPoint, w: number, h: number, v: IPoint
): IPoint {
	const zeroWidth = w === 0;
	const zeroHeight = h === 0;
	const { x, y } = location;
	if(zeroWidth && zeroHeight) {
		return fixVector(constrain, location, v);
	} else if(zeroWidth || zeroHeight) {
		v = fixVector(constrain, location, v);
		const p = zeroWidth ? { x, y: y + h } : { x: x + w, y };
		return fixVector(constrain, p, v);
	} else {
		// We allow at most one tip to go beyond the range of the sheet.
		const data = getDots(location, w, h)
			.map(p => {
				const fix = fixVector(constrain, p, v);
				const dx = fix.x - v.x;
				const dy = fix.y - v.y;
				const d = dx * dx + dy * dy;
				return { p, d, fix };
			})
			.filter(e => e.d > 0)
			.sort((a, b) => b.d - a.d);
		if(data.length <= 1) return v;
		let result = data[1].fix;
		if(data[2]) result = fixVector(constrain, data[2].p, result);
		if(data[3]) result = fixVector(constrain, data[3].p, result);
		return result;
	}
}

function fixVector(constrain: ConstrainFunc, pt: IPoint, v: IPoint): IPoint {
	const target = { x: pt.x + v.x, y: pt.y + v.y };
	const fix = constrain(target);
	return { x: fix.x - pt.x, y: fix.y - pt.y };
}

/** Flap tip positions, ordered by quadrants. */
export function getDots(location: IPoint, w: number, h: number): IPoint[] {
	const { x, y } = location;
	return [
		{ x: x + w, y: y + h },
		{ x, y: y + h },
		location,
		{ x: x + w, y },
	];
}

/** The number of flap tips outside the grid. */
export function countTipsOutside(
	location: IPoint, w: number, h: number, contains: Predicate<IPoint>
): number {
	return getDots(location, w, h).filter(p => !contains(p)).length;
}

export interface FlapGeometry {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly radius: number;
}

/** A rectangle in the sheet coordinates. */
export interface Bounds {
	readonly left: number;
	readonly right: number;
	readonly bottom: number;
	readonly top: number;
}

/** The direction of a resize handle; each component is -1, 0 or 1. */
export interface HandleDirection {
	readonly x: number;
	readonly y: number;
}

/** The upper limits of resizing flaps. */
export interface ResizeLimits {
	readonly radius: number;
	/** The limit of both the width and the height. */
	readonly size: number;
}

/**
 * The geometry of a flap after dragging one of its resize handles by the
 * given vector. The horizontal and the vertical handles change the width and
 * the height respectively, keeping the opposite side of the hinge rectangle
 * fixed. The diagonal ones change the radius, keeping the flap itself fixed.
 * In either case, the dragged side (or corner) follows the pointer.
 *
 * The radius, the width and the height do not grow beyond the given limits,
 * but values already beyond them are kept. If the result is not accepted by
 * `isValid`, the closest value towards the original one that is accepted will
 * be used instead.
 */
export function resizeFlap(
	start: FlapGeometry, dir: HandleDirection, v: IPoint,
	limits: ResizeLimits, isValid: Predicate<FlapGeometry>
): FlapGeometry {
	const { x: sx, y: sy } = dir;

	// The number of grid units by which the dragged side (or corner) moves
	let target: number;
	let make: (k: number) => FlapGeometry;
	if(sx && sy) {
		// The vector is projected onto the diagonal, which gives the movement
		// of the corner along each axis, one unit per unit of radius.
		const r = start.radius;
		target = Math.round((v.x * sx + v.y * sy) / 2);
		const max = Math.max(limits.radius, r);
		target = Math.min(Math.max(target, 1 - r), max - r);
		make = k => ({ ...start, radius: r + k });
	} else {
		const horizontal = sx != 0;
		const s = horizontal ? sx : sy;
		const size = horizontal ? start.width : start.height;
		const pos = horizontal ? start.x : start.y;
		target = Math.round(s * (horizontal ? v.x : v.y));
		const max = Math.max(limits.size, size);
		target = Math.min(Math.max(target, -size), max - size);
		make = k => {
			const p = s < 0 ? pos - k : pos;
			return horizontal ?
				{ ...start, x: p, width: size + k } :
				{ ...start, y: p, height: size + k };
		};
	}
	const step = Math.sign(target);
	for(let k = target; k != 0; k -= step) {
		const result = make(k);
		if(isValid(result)) return result;
	}
	return start;
}

/**
 * Whether the axis-parallel square of the given center and half size overlaps
 * the given convex polygon (touching counts), by the separating axis theorem.
 */
export function squareOverlapsConvex(
	c: IPoint, half: number, polygon: readonly IPoint[]
): boolean {
	const xs = polygon.map(p => p.x);
	const ys = polygon.map(p => p.y);
	if(
		c.x + half < Math.min(...xs) || c.x - half > Math.max(...xs) ||
		c.y + half < Math.min(...ys) || c.y - half > Math.max(...ys)
	) return false;

	const n = polygon.length;
	const center = {
		x: xs.reduce((a, b) => a + b, 0) / n,
		y: ys.reduce((a, b) => a + b, 0) / n,
	};
	const corners = [-1, 1].flatMap(dx => [-1, 1].map(dy =>
		({ x: c.x + dx * half, y: c.y + dy * half })
	));
	for(let i = 0; i < n; i++) {
		const a = polygon[i], b = polygon[(i + 1) % n];
		const side = (q: IPoint): number =>
			(b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
		const inner = Math.sign(side(center));
		if(corners.every(q => side(q) * inner < 0)) return false;
	}
	return true;
}

/**
 * Whether all the given points lie inside the given convex polygon
 * (touching the boundary counts).
 */
export function pointsInConvex(
	points: readonly IPoint[], polygon: readonly IPoint[]
): boolean {
	const n = polygon.length;
	const center = {
		x: polygon.reduce((a, p) => a + p.x, 0) / n,
		y: polygon.reduce((a, p) => a + p.y, 0) / n,
	};
	for(let i = 0; i < n; i++) {
		const a = polygon[i], b = polygon[(i + 1) % n];
		const side = (q: IPoint): number =>
			(b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
		const inner = Math.sign(side(center));
		if(points.some(q => side(q) * inner < 0)) return false;
	}
	return true;
}

export function rectangularConstrain(w: number, h: number, p: IPoint): IPoint {
	let { x, y } = p;
	if(x < 0) x = 0;
	if(x > w) x = w;
	if(y < 0) y = 0;
	if(y > h) y = h;
	return { x, y };
}

export function diagonalConstrain(w: number, _: number, p: IPoint): IPoint {
	let { x, y } = p;
	const s = w, h = s % 2;
	const f = (s - h) / 2;
	const c = (s + h) / 2;

	if(x + y < f) {
		const d = f - x - y;
		x += Math.floor(d / 2);
		y += Math.ceil(d / 2);
	}

	if(y - x > c) {
		const d = y - x - c;
		x += Math.floor(d / 2);
		y -= Math.ceil(d / 2);
	}

	if(x - y > c) {
		const d = x - y - c;
		x -= Math.floor(d / 2);
		y += Math.ceil(d / 2);
	}

	if(x + y > c + s) {
		const d = x + y - c - s;
		x -= Math.floor(d / 2);
		y -= Math.ceil(d / 2);
	}

	if(x < 0) x = 0;
	if(x > s) x = s;

	return { x, y };
}

/**
 * The integral shift closest to zero that brings all the given values into the
 * range [min, max], or `null` if there's none.
 */
export function fitRange(
	values: readonly number[], min: number, max: number
): number | null {
	const lo = min - Math.min(...values);
	const hi = max - Math.max(...values);
	if(lo > hi) return null;
	return Math.min(Math.max(0, Math.ceil(lo)), Math.floor(hi));
}

/**
 * The shortest integral shift that brings all the given points into the
 * diagonal grid of the given size (see {@link DiagonalGrid.$contains}).
 *
 * In the coordinates u = x + y and v = x - y, the grid is a rectangle, so the
 * shift in each coordinate is found separately. But a shift (dx, dy) changes
 * u and v by the same parity, so the shifts have to be adjusted if they differ
 * in parity.
 */
export function diagonalFitShift(
	s: number, points: readonly IPoint[]
): IPoint | null {
	const h = s % 2;
	const f = (s - h) / 2;
	const c = (s + h) / 2;
	const us = points.map(p => p.x + p.y);
	const vs = points.map(p => p.x - p.y);
	const du = fitRange(us, f, c + s);
	const dv = fitRange(vs, -c, c);
	if(du === null || dv === null) return null;
	let best: [number, number] | null = null;
	let min = Number.POSITIVE_INFINITY;
	for(const [u, v] of [
		[du, dv], [du - 1, dv], [du + 1, dv], [du, dv - 1], [du, dv + 1],
	]) {
		if((u - v) % 2 != 0) continue;
		if(fitRange(us.map(x => x + u), f, c + s) !== 0) continue;
		if(fitRange(vs.map(x => x + v), -c, c) !== 0) continue;
		const d = u * u + v * v;
		if(d < min) [best, min] = [[u, v], d];
	}
	if(!best) return null;
	const [u, v] = best;
	return { x: (u + v) / 2, y: (u - v) / 2 };
}

type Range = readonly [min: number, max: number];

/**
 * The shift (du, dv) that brings the most of the given points into the given
 * ranges of the coordinates, and among those the shortest one. If `parity` is
 * set, du and dv must be of the same parity.
 *
 * The points inside form a box in the space of shifts, so the best shifts
 * form a box whose sides are the shifts bringing some point exactly onto the
 * boundary, and the shortest one is either zero or on those sides in each
 * coordinate. With the parity, it could also be off by one.
 */
export function leastOutsideShift(
	us: readonly number[], vs: readonly number[],
	uRange: Range, vRange: Range, parity: boolean
): [number, number] {
	const candidates = (values: readonly number[], range: Range): number[] => {
		const [lo, hi] = range;
		const result = new Set([0]);
		for(const x of values) {
			for(const d of [lo - x, hi - x]) {
				result.add(d);
				if(parity) {
					result.add(d - 1);
					result.add(d + 1);
				}
			}
		}
		return [...result];
	};
	let best: [number, number] = [0, 0];
	let bestInside = -1, bestDist = Number.POSITIVE_INFINITY;
	const [vLo, vHi] = vRange;
	for(const du of candidates(us, uRange)) {
		const inside = vs
			.filter((_, i) => isIn(us[i] + du, uRange))
			.sort((a, b) => a - b);
		if(inside.length < bestInside) continue;
		for(const dv of candidates(vs, vRange)) {
			if(parity && (du - dv) % 2 != 0) continue;
			const count =
				upperBound(inside, vHi - dv) - lowerBound(inside, vLo - dv);
			const dist = du * du + dv * dv;
			if(count > bestInside || count == bestInside && dist < bestDist) {
				best = [du, dv];
				bestInside = count;
				bestDist = dist;
			}
		}
	}
	return best;
}

function isIn(value: number, [min, max]: Range): boolean {
	return min <= value && value <= max;
}

/** The number of sorted values less than the given one. */
function lowerBound(sorted: readonly number[], value: number): number {
	let lo = 0, hi = sorted.length;
	while(lo < hi) {
		const mid = (lo + hi) >>> 1;
		if(sorted[mid] < value) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** The number of sorted values not greater than the given one. */
function upperBound(sorted: readonly number[], value: number): number {
	let lo = 0, hi = sorted.length;
	while(lo < hi) {
		const mid = (lo + hi) >>> 1;
		if(sorted[mid] <= value) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** See {@link leastOutsideShift}. */
export function diagonalLeastOutsideShift(
	s: number, points: readonly IPoint[]
): IPoint {
	const h = s % 2;
	const f = (s - h) / 2;
	const c = (s + h) / 2;
	const [du, dv] = leastOutsideShift(
		points.map(p => p.x + p.y), points.map(p => p.x - p.y),
		[f, c + s], [-c, c], true
	);
	return { x: (du + dv) / 2, y: (du - dv) / 2 };
}
