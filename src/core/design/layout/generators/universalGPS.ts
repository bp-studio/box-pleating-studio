import { generate } from "core/math/gops";
import { gcd } from "core/math/utils/gcd";
import { clone } from "shared/utils/clone";
import { Piece } from "../pattern/piece";
import { Gadget } from "../pattern/gadget";
import { Direction } from "shared/types/direction";

import type { JGadget, JOverlap, JPiece } from "shared/json";

/**
 * The universal GPS strategy. Guaranteed to find a pattern in a single overlap.
 *
 * The pieces are searched in the overlap scaled up by an even factor d, such
 * that when scaled back, `v` is integral (and `u` is a multiple of 1/d). The
 * smallest such d is used.
 */
export function* universalGPS(o: JOverlap, sx: number): Generator<JGadget> {
	const d = getScale(o, sx);
	if(d === undefined) return;

	const bigO = clone(o);
	bigO.ox *= d; bigO.oy *= d;
	for(const p of generate(bigO.ox, bigO.oy, sx * d)) {
		const p1 = new Piece(p).$shrink(d);
		if(!Number.isInteger(p1.v)) continue;
		const { ox, oy, u, v } = p1;
		const p2: JPiece = { ox, oy, u: v, v: u };
		const pt1 = { x: 0, y: 0 }, pt2 = { x: oy + u + v, y: ox + u + v };
		p1.detours = [[pt1, pt2]];
		p2.detours = [[pt2, pt1]];
		const x = p1.oy + p1.u + p1.v, s = Math.ceil(x) - x;
		const g = new Gadget({ pieces: [p1, p2] });
		const gr = g.$reverseGPS();
		yield g.$addSlack(Direction.LL, s);
		yield gr.$addSlack(Direction.UR, s);
	}
}

/**
 * The smallest even scale d at which {@link generate} yields a piece with
 * integral `v` after scaling back, or `undefined` if there is none.
 *
 * Scaled back, such a piece has an integral V and U = ox * oy / (2V), and it
 * fits if U + V + oy <= sx. It is yielded at the scale d if and only if d is
 * even and d * U is integral. So instead of trying d = 2, 4, 6, ... in turn,
 * which takes about p^3 steps if ox = oy = p is a large prime, we find the
 * smallest d required among all such V directly.
 */
function getScale(o: JOverlap, sx: number): number | undefined {
	const { ox, oy } = o;
	const area = ox * oy; // twice the area of the overlap
	let result: number | undefined;
	for(let v = 1; v + oy < sx; v++) {
		// U + V + oy <= sx, multiplied by 2V
		if(area + 2 * v * (v + oy) > 2 * v * sx) continue;
		// The denominator of U = area / 2V, which must divide d
		const den = 2 * v / gcd(area, 2 * v);
		const d = den % 2 ? den * 2 : den;
		if(result === undefined || d < result) result = d;
		if(result == 2) break; // the smallest possible
	}
	return result;
}
