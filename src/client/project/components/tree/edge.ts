import { computed, shallowRef } from "vue";
import { Polygon, SmoothGraphics } from "pixi.js";

import { Control } from "client/base/control";
import { Layer } from "client/shared/layers";
import { Label } from "client/utils/label";
import { Direction } from "shared/types/direction";
import { style } from "client/services/styleService";
import { FieldCommand } from "client/project/changes/commands/fieldCommand";
import { norm } from "shared/types/geometry";
import { MAX_TREE_HEIGHT } from "shared/types/constants";
import { SelectionController } from "client/controllers/selectionController";

import type { SmoothGraphicsLike } from "client/utils/contourUtil";
import type { LabelView } from "client/utils/label";
import type { JEdge } from "shared/json";
import type { Tree } from "./tree";
import type { Vertex } from "./vertex";

const HIT_WIDTH = 5;
const LABEL_DISTANCE = 0.5;

//=================================================================
/**
 * {@link Edge} is the control of an edge in the tree.
 */
//=================================================================
export class Edge extends Control implements LabelView, ISerializable<JEdge> {

	public readonly $tag: string;
	public readonly type = "Edge";
	public readonly $priority: number = 0;

	private readonly _length = shallowRef(0);

	public readonly $v1: Vertex;
	public readonly $v2: Vertex;

	public readonly $label: Label;
	private readonly _tree: Tree;
	private readonly _line: SmoothGraphics = new SmoothGraphics();

	constructor(tree: Tree, v1: Vertex, v2: Vertex, length: number) {
		const sheet = tree.$sheet;
		super(sheet);
		this._tree = tree;
		this.$selectedCursor = "pointer";

		this.$tag = `e${v1.id},${v2.id}`;
		this.$v1 = v1;
		this.$v2 = v2;
		this._length.value = length;

		this.$setupHit(this._line);
		this.$addRootObject(this._line, sheet.$layers[Layer.edge]);

		this.$label =
			this.$addRootObject(new Label(sheet), sheet.$layers[Layer.label]);
		this.$label.$distance = LABEL_DISTANCE;

		this.$reactDraw(this._draw, this._hitArea, this._drawLabel);
	}

	public toJSON(): JEdge {
		return {
			n1: this.$v1.id,
			n2: this.$v2.id,
			length: this._length.value,
		};
	}

	////////////////////////////////////////////////////////////////////////////
	// Proxy properties
	////////////////////////////////////////////////////////////////////////////

	public get length(): number {
		return this._length.value;
	}
	public set length(v: number) {
		const oldValue = this._length.value;
		if(v < 1 || oldValue === v) return;
		this._length.value = v;
		this.$project.history.$fieldChange(this, "length", oldValue, v, false);
		const manager = this.$project.design.$batchUpdateManager;
		FieldCommand.$setterPromise = manager.$addEdge(this.toJSON());
	}

	////////////////////////////////////////////////////////////////////////////
	// Interface methods
	////////////////////////////////////////////////////////////////////////////

	public split(): Promise<void> {
		return this._tree.$split(this);
	}

	public deleteAndMerge(): Promise<void> {
		return this._tree.$merge(this);
	}

	public async delete(): Promise<void> {
		const v = this.$getLeaf();
		if(v) {
			await this._tree.$vertices.$delete([v]);
			SelectionController.clear();
		}
	}

	/** For controlling max tree height. See {@link MAX_TREE_HEIGHT}. */
	public get maxLength(): number {
		if(this.$destructed) return 1;
		const child = this.$v1.$dist > this.$v2.$dist ? this.$v1 : this.$v2;
		const branchHeight = child.$dist + child.$height;
		return MAX_TREE_HEIGHT - branchHeight + this._length.value;
	}

	public get isRiver(): boolean {
		return !this.$destructed && !this.$getLeaf();
	}

	public get isDeletable(): boolean {
		return !this.$destructed && !this._tree.isMinimal;
	}

	public get cannotSplit(): boolean {
		if(this.maxLength == 1) return true;
		return this._tree.$vertices.$isMaximal;
	}

	public goToDual(): void {
		this._tree.$goToDual(this);
	}

	/** The flap of the leaf, or the river. */
	public override $getDual(): Control | undefined {
		if(this.$destructed) return undefined;
		const layout = this._tree.$project.design.layout;
		const leaf = this.$getLeaf();
		if(leaf) return layout.$flaps.get(leaf.id);
		return layout.$rivers.get(this.$v1.id, this.$v2.id);
	}

	////////////////////////////////////////////////////////////////////////////
	// Public methods
	////////////////////////////////////////////////////////////////////////////

	public $getLeaf(): Vertex | undefined {
		if(this.$v1.isLeaf) return this.$v1;
		if(this.$v2.isLeaf) return this.$v2;
	}

	////////////////////////////////////////////////////////////////////////////
	// Drawing methods
	////////////////////////////////////////////////////////////////////////////

	public $drawLine(graphics: SmoothGraphicsLike): void {
		const { x1, x2, y1, y2 } = this._coordinates.value;
		const sh = this.$sheet.$shrink;
		const width = this.$hovered || this.$appearsSelected ?
			style.edge.hover : style.edge.width;
		let color = style.edge.color;
		if(this.$hovered) color = style.edge.hovered;
		if(this.$appearsSelected) color = style.edge.selected;
		graphics.clear()
			.moveTo(x1, y1)
			.lineTo(x2, y2)
			.stroke({
				width: width * sh,
				color,
			});
	}

	private _draw(): void {
		this.$drawLine(this._line);
	}

	private _drawLabel(): void {
		const { x1, x2, y1, y2 } = this._coordinates.value;
		const dir = getDirectionOfSlope((y2 - y1) / (x2 - x1));
		this.$label.$color =
			this.$appearsSelected ? style.edge.selected : undefined;
		this.$label.$draw(
			this.length.toString(), (x1 + x2) / 2, (y1 + y2) / 2, dir
		);
	}

	private _hitArea(): void {
		const { x1, x2, y1, y2 } = this._coordinates.value;

		// Update hit area
		let x = x2 - x1;
		let y = y2 - y1;
		const length = norm(x, y);
		if(length == 0) {
			this._line.hitArea = null;
		} else {
			const s = this.$sheet.$scale;
			x *= HIT_WIDTH / length / s;
			y *= HIT_WIDTH / length / s;
			this._line.hitArea = new Polygon([
				{ x: x1 + y, y: y1 - x },
				{ x: x2 + y, y: y2 - x },
				{ x: x2 - y, y: y2 + x },
				{ x: x1 - y, y: y1 + x },
			]);
		}
	}

	private readonly _coordinates = computed(() => {
		const { x: x1, y: y1 } = this.$v1._location;
		const { x: x2, y: y2 } = this.$v2._location;
		return { x1, x2, y1, y2 };
	});
}

const T675 = Math.SQRT2 + 1;
const T225 = Math.SQRT2 - 1;

function getDirectionOfSlope(slope: number): Direction {
	if(slope == -Infinity) slope = Infinity;
	if(slope > T675) return Direction.R;
	else if(slope > T225) return Direction.LR;
	else if(slope > -T225) return Direction.B;
	else if(slope > -T675) return Direction.LL;
	else return Direction.L;
}
