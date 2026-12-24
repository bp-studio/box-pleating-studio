import { shallowRef } from "vue";

import { GridType } from "shared/json/enum";
import { Direction } from "shared/types/direction";
import { Grid } from "./grid";
import { chebyshev } from "client/utils/chebyshev";
import { MAX_SHEET_SIZE, MIN_DIAG_SIZE } from "shared/types/constants";
import {
	diagonalConstrain, diagonalFitShift, diagonalLeastOutsideShift
} from "./constrain";
import { resizeDiagonal } from "./resize";

import type { GraphicsLike } from "client/utils/contourUtil";
import type { Path, TransformationMatrix } from "shared/types/geometry";
import type { JSheet } from "shared/json/components";
import type { Sheet } from "../sheet";
import type { Bounds, HandleDirection } from "./constrain";

const DEFAULT_SIZE = 16;

//=================================================================
/**
 * {@link DiagonalGrid} is the grid that places a square sheet diagonally.
 */
//=================================================================
export class DiagonalGrid extends Grid {

	private _testSize: number;
	private _testShift: IPoint | undefined;

	private readonly _size = shallowRef(0);

	constructor(sheet: Sheet, width?: number, height?: number) {
		super(sheet, GridType.diagonal);
		width ??= DEFAULT_SIZE;
		height ??= DEFAULT_SIZE;
		this._testSize = this._size.value = Math.round((width + height) / 2);
		if(!sheet.$project.history.$isLocked) this._initialFit();
	}

	public toJSON(): JSheet {
		return {
			type: this.type,
			height: this._size.value,
			width: this._size.value,
		};
	}

	////////////////////////////////////////////////////////////////////////////
	// Proxy properties
	////////////////////////////////////////////////////////////////////////////

	public get diameter(): number {
		return this._size.value;
	}

	public get size(): number {
		return this._size.value;
	}
	public set size(v: number) {
		if(this.$project.history.$isLocked) {
			// Skip all checks and effects
			this._testSize = this._size.value = v;
			return;
		}

		if(v < MIN_DIAG_SIZE || v > MAX_SHEET_SIZE) return;
		const oldValue = this.size;
		this._testSize = v;
		const offset = (v % 2 ? Math.floor : Math.ceil)((v - oldValue) / 2);
		this._testShift = { x: offset, y: offset };
		if(v < oldValue && !this._testFit()) {
			const range = Math.ceil((oldValue - v) / 2);
			if(!this._tryShift(range)) {
				this._testSize = this._size.value;
				this._testShift = undefined;
				return;
			}
		}

		const flush = !this._applyOffset();
		this._size.value = v;
		this.$project.history.$fieldChange(this, "size", oldValue, v, flush);
	}

	////////////////////////////////////////////////////////////////////////////
	// Public methods
	////////////////////////////////////////////////////////////////////////////

	public override $canSubdivide(): boolean {
		return this._size.value * 2 <= MAX_SHEET_SIZE;
	}

	public override $getResizeCenter(): IPoint {
		return this.$getCenter();
	}

	public override $getCenter(): IPoint {
		return { x: this._size.value / 2, y: this.size / 2 };
	}

	public override $setDimension(width: number, height: number): void {
		if(width != height) throw new Error("Dimension mismatch for diagonal grid.");
		const oldValue = this._size.value;
		this._testSize = this._size.value = width;
		this.$project.history.$fieldChange(this, "size", oldValue, width, false);
	}

	public override $fixDimension(d: IDimension): void {
		if(d.height < MIN_DIAG_SIZE) d.height = MIN_DIAG_SIZE;
		if(d.width < MIN_DIAG_SIZE) d.width = MIN_DIAG_SIZE;
	}

	public $constrain(p: IPoint): IPoint {
		return diagonalConstrain(this._size.value, this._size.value, p);
	}

	public $getFitShift(points: readonly IPoint[]): IPoint | null {
		return diagonalFitShift(this._size.value, points);
	}

	protected override _getLeastOutsideShift(
		points: readonly IPoint[]
	): IPoint {
		return diagonalLeastOutsideShift(this._size.value, points);
	}

	public $contains(p: IPoint): boolean {
		let { x, y } = p;
		const s = this._testSize, h = s % 2;
		const f = (s - h) / 2;
		const c = (s + h) / 2;
		if(this._testShift) {
			x += this._testShift.x;
			y += this._testShift.y;
		}
		return x + y >= f && y - x <= c && x - y <= c && x + y <= c + s;
	}

	public $getLabelDirection(x: number, y: number): Direction {
		const shift = this._size.value % 2;
		const s = this._size.value + shift, h = s / 2;
		if(shift == 0) {
			if(x == 0 && y == h) return Direction.L;
			if(x == h && y == 0) return Direction.B;
			if(x == h && y == s) return Direction.T;
			if(x == s && y == h) return Direction.R;
		}
		if(x + y == h - shift) return Direction.LL;
		// eslint-disable-next-line @typescript-eslint/no-magic-numbers
		if(x + y == h * 3 - shift) return Direction.UR;
		if(x - y == h) return Direction.LR;
		if(y - x == h) return Direction.UL;
		return Direction.B;
	}

	public $getBorderPath(size?: IDimension): Path {
		const s = size ? size.width : this._size.value;
		let full = s + s % 2, half = full / 2;
		const shift = s % 2 / 2;
		full -= shift;
		half -= shift;
		return [
			{ x: half, y: -shift },
			{ x: full, y: half },
			{ x: half, y: full },
			{ x: -shift, y: half },
		];
	}

	public $drawGrid(grid: GraphicsLike, dim?: IDimension): void {
		const size = dim ? dim.width : this._size.value;
		const shift = size % 2;
		for(let i = 1 - shift; i < size + shift; i++) {
			const offset = Math.abs(i - size / 2) - shift / 2;
			grid.moveTo(offset, i);
			grid.lineTo(size - offset, i);
			grid.moveTo(i, offset);
			grid.lineTo(i, size - offset);
		}
	}

	public $getResized(dir: HandleDirection, v: IPoint): Bounds {
		const size = this._size.value;
		const k = resizeDiagonal(size, dir, v, this._anchors());
		return { left: -k, right: size + k, bottom: -k, top: size + k };
	}

	public $getTransformMatrix(
		size: number, reorient: boolean
	): TransformationMatrix {
		const full = this.$renderWidth;
		const s = size / full;
		const shift = this._size.value % 2 / 2;
		if(reorient) {
			const offset = full - 2 * shift;
			return [s, s, s, -s, -s * offset, 0];
		} else {
			const offset = full / 2 - shift;
			return [s, 0, 0, -s, -s * offset, s * offset];
		}
	}

	public readonly $cornerResizable = false;

	public get $offset(): IPoint {
		const shift = this._size.value % 2 / 2;
		return { x: -shift, y: -shift };
	}

	public get $renderHeight(): number {
		return this._size.value + this._size.value % 2;
	}

	public get $renderWidth(): number {
		return this._size.value + this._size.value % 2;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private get _span(): [number, number, number, number] {
		const anchors = this._anchors();
		const xpy = anchors.map(p => p.x + p.y);
		const ymx = anchors.map(p => p.y - p.x);
		const xpyMax = Math.max(...xpy), xpyMin = Math.min(...xpy);
		const ymxMax = Math.max(...ymx), ymxMin = Math.min(...ymx);
		return [xpyMin, xpyMax, ymxMin, ymxMax];
	}

	private _initialFit(): void {
		if(this._testFit()) return;

		const [xpyMin, xpyMax, ymxMin, ymxMax] = this._span;
		this._testSize =
			Math.ceil(Math.max(xpyMax - xpyMin, ymxMax - ymxMin) / 2);

		const a = (xpyMax + xpyMin) / 2, b = (ymxMax + ymxMin) / 2;
		const x = Math.round((this._testSize - a + b) / 2);
		const y = Math.round((this._testSize - a - b) / 2);
		this._testShift = { x, y };

		while(!this._testFit()) {
			this._testSize++;
			if(this._testSize % 2 == 0) {
				this._testShift = {
					x: this._testShift.x + 1,
					y: this._testShift.y + 1,
				};
			}
		}
		this._size.value = this._testSize;
		this._applyOffset();
	}

	private _applyOffset(): boolean {
		try {
			if(
				!this._testShift ||
				this._testShift.x === 0 && this._testShift.y === 0
			) {
				return false;
			}
			this._shift(this._testShift);
			return true;
		} finally {
			this._testShift = undefined;
		}
	}

	/**
	 * For now we just try all possible shifting with brute-force
	 * until we find one that works.
	 */
	private _tryShift(range: number): boolean {
		for(let r = 1; r <= range; r++) {
			for(const pt of chebyshev(r)) {
				this._testShift = pt;
				if(this._testFit()) return true;
			}
		}
		return false;
	}
}
