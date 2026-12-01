import { State } from "core/service/state";
import { Store } from "./store";
import { Point } from "core/math/geometry/point";
import { configGenerator } from "./generators/configGenerator";
import { Quadrant, minQuadrantWeightComparator } from "./pattern/quadrant";
import { SlashDirection, makePerQuadrant, quadrantNumber } from "shared/types/direction";
import { getOrSetEmptyArray } from "shared/utils/map";
import { NodeSet } from "./nodeSet";
import { Joiner } from "./joiner/joiner";

import type { QuadrantCode, PerQuadrant, QuadrantDirection } from "shared/types/direction";
import type { Pattern } from "./pattern/pattern";
import type { JJunctions, JOverlap, JQuadrilateral, JRepository, JStretch, NodeId } from "shared/json";
import type { Configuration } from "./configuration";
import type { ValidJunction, Junctions, getStructureSignature } from "./junction/validJunction";
import type { Stretch } from "./stretch";
import type { processNode } from "../tasks/patternContour";

type OppositeMap = Record<NodeId, NodeId[]>;

//=================================================================
/**
 * {@link Repository} consists of several {@link Configuration}s for a
 * {@link Stretch}.
 *
 * The motivation behind {@link Repository} is that when the structure of
 * a {@link Stretch} changes temporarily, or the {@link Stretch}
 * become temporarily inactive due to dragging,
 * a {@link Repository} helps memorizing the original combinations of
 * {@link Pattern}s.
 */
//=================================================================
export class Repository implements ISerializable<JRepository | undefined> {

	public readonly $stretch: Stretch;

	/** Signature string created by {@link getStructureSignature}. */
	public readonly $signature: string;

	/**
	 * Coefficient of transformation; same as the
	 * {@link ValidJunction.$f $f} of the first junction.
	 */
	public readonly $f: ISignPoint;

	/** Mapping quadrant codes to {@link Quadrant}s. */
	public readonly $quadrants: ReadonlyMap<QuadrantCode, Quadrant>;

	/**
	 * List {@link Quadrant}s by {@link QuadrantDirection} and sorted in tracing
	 * ordering.
	 */
	public readonly $directionalQuadrants: PerQuadrant<Quadrant[]>;

	public readonly $junctions: JJunctions;

	/**
	 * Mapping each flap id to those flap ids that are immediately opposing it.
	 * Used for speeding up the processing of pattern contours in raw mode.
	 * @see {@link processNode}
	 * @since 20241024
	 */
	public readonly $oppositeMap: Readonly<OppositeMap>;

	/**
	 * Whether the structure of this {@link Repository} makes sense. See
	 * {@link _checkValidity}().
	 */
	public readonly $isValid: boolean;

	/**
	 * The reference point of the stretch,
	 * which is the {@link ValidJunction.$tip} of the first junction.
	 *
	 * When all flaps involved moved simultaneously,
	 * we can use this to move the {@link Pattern}.
	 */
	public $origin: Point;

	/** {@link NodeSet} associated with this {@link Repository}. */
	public $nodeSet: NodeSet;

	private readonly _configurations: Store<Configuration>;

	private readonly _joinerCache: Map<string, Joiner> = new Map();

	/** The current index of {@link Configuration}. */
	private _index: number = 0;

	constructor(
		stretch: Stretch, junctions: Junctions, signature: string,
		prototype?: JStretch
	) {
		this.$stretch = stretch;
		this.$signature = signature;
		this.$f = junctions[0].$f;
		this.$origin = new Point(junctions[0].$tip);

		const { map, directional, oppositeMap } = createQuadrants(junctions);
		this.$quadrants = map;
		this.$directionalQuadrants = directional;
		this.$oppositeMap = oppositeMap;
		this.$nodeSet = new NodeSet(junctions, map);

		State.$newRepositories.add(this);
		State.$repoToProcess.add(this);

		this.$junctions = junctions.map(j => j.$toOrientedJSON(this.$f));
		this.$isValid = Boolean(prototype?.pattern) || this._checkValidity();

		this._configurations = new Store(configGenerator(this, prototype));
		if(prototype?.repo) {
			this._configurations.$rest();
			this._index = prototype.repo.index;
		}
	}

	public toJSON(): JRepository | undefined {
		if(!this._configurations.$done) return undefined;
		return {
			configurations: this.$configurations.map(
				config => config.toJSON(true)
			),
			index: this._index,
		};
	}

	public set $index(v: number) {
		this._index = v;
		this.$configuration?.$tryUpdateOrigin();
	}

	public get $direction(): SlashDirection {
		return this.$f.x == this.$f.y ? SlashDirection.FW : SlashDirection.BW;
	}

	public get $configuration(): Configuration | null {
		const configurations = this._configurations.$entries;
		if(configurations.length === 0) return null;
		return configurations[this._index];
	}

	public get $configurations(): readonly Configuration[] {
		return this._configurations.$entries;
	}

	public get $pattern(): Pattern | null {
		return this.$configuration?.$pattern ?? null;
	}

	/** Stop when the first {@link Pattern} is found. */
	public $init(): void {
		this._configurations.$next();
	}

	/** Find all {@link Pattern}s when there's free time. */
	public $complete(): void {
		this._configurations.$rest();
		for(const config of this._configurations.$entries) {
			config.$complete();
		}
	}

	/** Try to update {@link $origin}, and return if changes has been made. */
	public $tryUpdateOrigin(origin: IPoint): boolean {
		if(this.$origin.eq(origin)) return false;

		this.$origin = new Point(origin);
		this.$refreshDevices();
		return true;
	}

	/**
	 * Mark the {@link Device}s of all {@link Pattern}s for updating, as if the
	 * origin has moved. Those of the current {@link Pattern} are updated in the
	 * current round, and the rest are updated when switched to.
	 */
	public $refreshDevices(): void {
		this.$configurations.forEach(c => c.$originDirty = true);
		this.$configuration?.$tryUpdateOrigin();
	}

	/**
	 * In a 3-flap layout, calculate the maximal allowing distance from the
	 * intersection anchor to the shared corner.
	 * @param oriented Sharing lower-left corner
	 */
	public $getMaxIntersectionDistance(
		r1: JQuadrilateral, r2: JQuadrilateral, oriented: boolean
	): number {
		const q = oriented ? 2 : 0;
		const n1 = r1.c[q].e as NodeId;
		const n2 = r2.c[q].e as NodeId;
		const n3 = r1.c[2 - q].e as NodeId;
		return this.$nodeSet.$distTriple(n1, n2, n3).d3;
	}

	/** Create (or reuse) a {@link Joiner} by the {@link JOverlap}s. */
	public $getJoiner(overlaps: readonly JOverlap[]): Joiner {
		// The join strategies are irrelevant to the Joiner (unlike the gadget
		// strategies), so we exclude them from the key, so that the same Joiner
		// can be reused across ranks.
		const key = JSON.stringify(
			overlaps, (k, v: unknown) => k == "join" ? undefined : v
		);
		let j = this._joinerCache.get(key);
		if(!j) this._joinerCache.set(key, j = new Joiner(overlaps, this));
		return j;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	/**
	 * Perform some basic checks to see if it's remotely possible
	 * for this {@link Repository} to have a working pattern.
	 */
	private _checkValidity(): boolean {
		if(this.$junctions.length == 1) return true;
		for(const quadrants of this.$directionalQuadrants) {
			for(const quadrant of quadrants) {
				if(!quadrant.$checkValidity(this.$nodeSet)) return false;
			}
		}
		return !this._hasCrossingJunctions();
	}

	/**
	 * Whether two {@link ValidJunction}s among four distinct flaps necessarily
	 * cross each other, in which case there cannot be any pattern.
	 *
	 * In the transformed coordinates (by {@link $f}), every junction connects
	 * a lower-left flap corner to an upper-right one by ridges (including the
	 * diagonal ones leading to the devices) that are monotone in both axes.
	 * If one junction starts strictly to the lower-right of the start of
	 * another, and ends strictly to the upper-left of the end of it, then the
	 * ridges must cross each other within the x-range of the former, which is
	 * never allowed, even if the devices themselves do not overlap.
	 */
	private _hasCrossingJunctions(): boolean {
		const segments = this.$junctions.map(j => {
			const [p1, p2] = [j.c[0], j.c[2]].map(c => {
				const node = State.m.$tree.$nodes[c.e as NodeId]!;
				const p = node.$AABB.$points[c.q!];
				return { e: c.e, x: p.x * this.$f.x, y: p.y * this.$f.y };
			});
			return p1.x < p2.x ? [p1, p2] : [p2, p1];
		});
		for(const [i, [a1, b1]] of segments.entries()) {
			for(const [a2, b2] of segments.slice(i + 1)) {
				const shared = [a2.e, b2.e].some(e => e == a1.e || e == b1.e);
				if(shared) continue;
				if(
					isLowerRight(a2, a1) && isLowerRight(b1, b2) ||
					isLowerRight(a1, a2) && isLowerRight(b2, b1)
				) return true;
			}
		}
		return false;
	}
}

/** Whether {@link p} is strictly to the lower-right of {@link q}. */
function isLowerRight(p: IPoint, q: IPoint): boolean {
	return p.x > q.x && p.y < q.y;
}

interface CreateQuadrantResult {
	readonly map: ReadonlyMap<QuadrantCode, Quadrant>;
	readonly oppositeMap: Readonly<OppositeMap>;
	readonly directional: PerQuadrant<Quadrant[]>;
}

function createQuadrants(junctions: Junctions): CreateQuadrantResult {
	const oppositeMap: OppositeMap = {};
	const quadrantCodes = new Map<QuadrantCode, ValidJunction[]>();

	for(const j of junctions) {
		const a = j.$a.id, b = j.$b.id;
		(oppositeMap[a] ||= []).push(b);
		(oppositeMap[b] ||= []).push(a);
		getOrSetEmptyArray(quadrantCodes, j.$q1).push(j);
		getOrSetEmptyArray(quadrantCodes, j.$q2).push(j);
	}

	const directional = makePerQuadrant<Quadrant[]>(_ => []);
	const map = new Map<QuadrantCode, Quadrant>();
	for(const [code, relevantJunctions] of quadrantCodes) {
		const quadrant = new Quadrant(code, relevantJunctions);
		map.set(code, quadrant);
		directional[quadrant.q].push(quadrant);
	}
	for(let q = 0; q < quadrantNumber; q++) {
		directional[q].sort(minQuadrantWeightComparator);
	}

	return { map, directional, oppositeMap };
}
