import { computed, shallowRef } from "vue";
import { Container, Graphics, Rectangle, SmoothGraphics } from "pixi.js";

import settings from "app/services/settingService";
import { View } from "client/base/view";
import { FULL_ZOOM, MARGIN } from "client/shared/constant";
import { display } from "client/screen/display";
import {
	Layer, createLayers, updateLayerVisibility
} from "client/shared/layers";
import { GridType } from "shared/json";
import { createGrid } from "./grid";
import { ZoomController } from "client/controllers/zoomController";
import { style } from "client/services/styleService";
import Analytics from "app/services/analyticsService";
import { SheetResizer } from "./sheetResizer";
import { HANDLE_EXTENT } from "./handles";
import {
	getCamera, getFittedTransform, getScale, getShrink, paneContains
} from "./sheetUtil";

import type {
	IEditor, LinearPart, Pane, TransformTarget
} from "./sheetUtil";
import type { ComputedRef } from "vue";
import type { Grid } from "./grid/grid";
import type { ITagObject } from "client/shared/interface";
import type { Independent } from "client/base/independent";
import type { Project } from "../project";
import type { Control } from "client/base/control";
import type { Design } from "../design";
import type { DesignMode, JSheet, JViewport, Memento } from "shared/json";

/** The minimal margin around the sheet that responds to the pointer. */
const MIN_HIT_MARGIN = 0.5;

//=================================================================
/**
 * {@link Sheet} represents a working area.
 */
//=================================================================
export class Sheet extends View implements ISerializable<JSheet>, ITagObject {

	public readonly $tag: DesignMode;

	/**
	 * The current scrolling position of this working area, in pixels.
	 *
	 * We made it {@link shallowRef} for better performance,
	 * and use {@link Readonly} to ensure that we use different instances each
	 * time.
	 */
	private readonly _scroll = shallowRef<IPoint>({ x: 0, y: 0 });
	public get $scroll(): IPoint { return this._scroll.value; }
	public set $scroll(v: IPoint) { this._scroll.value = v; }

	private readonly _zoom = shallowRef(FULL_ZOOM);
	public get $zoom(): number { return this._zoom.value; }
	public set $zoom(v: number) { this._zoom.value = v; }

	private readonly _type = shallowRef<GridType>(GridType.rectangular);
	private readonly _grid = shallowRef<Grid>(null!);

	/** The container of the sheet, transformed by the scale and scrolling. */
	public readonly $view: Container = new Container();

	/**
	 * The top-level container, which clips the {@link $view} to the
	 * {@link $pane} when the panes are split.
	 */
	private readonly _frame: Container = new Container();
	private readonly _frameMask: Graphics = new Graphics();

	/**
	 * The {@link Design} to which this sheet belongs. The sheets are created
	 * in the constructor of the design, so this is set afterwards (see
	 * {@link $setDesign}). It is reactive so that the computed values below
	 * won't get stuck with the result before it is set.
	 */
	private readonly _design = shallowRef<Design | null>(null);

	private readonly _pane = computed<Pane>(() => {
		const design = this._design.value;
		if(design) return design.$getPane(this.$tag);
		const { width, height } = display.viewport;
		return { x: 0, y: 0, width, height };
	});

	/** The camera, including the transition after resizing the sheet. */
	private readonly _camera = computed(
		() => this.$resizer.$applyTransition(getCamera(this))
	);

	/** Separated from {@link _camera}, as scrolling doesn't change it. */
	private readonly _scale = computed(() => this._camera.value.scale);

	/** The project to which it belongs. */
	public readonly $project: Project;

	public readonly $controls: Set<Control> = new Set();

	public readonly $independents: Set<Independent> = new Set();

	/** The layers. */
	private readonly _layers: Container[];

	/** The border of the sheet. */
	private _borderGraphics: SmoothGraphics = new SmoothGraphics();

	/** The grid lines. */
	private _gridGraphics: SmoothGraphics = new SmoothGraphics();

	/** The mask for the clipped layers. */
	private _mask: Graphics = new Graphics();

	private readonly _editor: IEditor;

	public readonly $resizer: SheetResizer;

	constructor(
		project: Project, parentView: Container,
		tag: DesignMode, editor: IEditor,
		json?: JSheet, state?: JViewport
	) {
		super();
		this.$project = project;
		this.$tag = tag;
		this._editor = editor;
		this.$resizer = new SheetResizer(this, editor);

		if(state) {
			this.$zoom = state.zoom;
			this.$scroll = state.scroll;
		}

		this.$addRootObject(this._frame, parentView);
		this._frame.addChild(this._frameMask, this.$view);
		this.$view.addChild(this._mask);
		this._layers = createLayers(this.$view, this._mask);

		this._layers[Layer.sheet]
			.addChild(this._borderGraphics, this._gridGraphics);
		this._layers[Layer.handle].addChild(this.$resizer.$handles.$container);

		this._type.value = json?.type ?? GridType.rectangular;
		this._grid.value =
			createGrid(this, this._type.value, json?.width, json?.height);

		// Computed no longer requires effect scope since Vue 3.5
		this.$imageDimension = computed(() => this._imageDimension);

		this.$reactDraw(
			this._drawSheet, this._positioning,
			() => updateLayerVisibility(this._layers),
			() => this.$resizer.$drawHandles(this._design.value?.sheet === this)
		);

		this._onDestruct(() => {
			// GC
			this._grid.value.$destruct();
			this._grid.value = null!;
		});
	}

	public toJSON(): JSheet {
		return this._grid.value.toJSON();
	}

	public $getViewport(): JViewport {
		return {
			zoom: this.$zoom,
			scroll: this.$scroll,
		};
	}

	public $clearSelection(): void {
		for(const c of this.$controls) c.$selected = false;
	}

	public $getSelectedTags(): string[] {
		const result: string[] = [];
		for(const c of this.$controls) if(c.$selected) result.push(c.$tag);
		return result;
	}

	////////////////////////////////////////////////////////////////////////////
	// Proxy properties
	////////////////////////////////////////////////////////////////////////////

	public get type(): GridType {
		return this._type.value;
	}
	public set type(v: GridType) {
		const oldValue = this._type.value;
		if(v == oldValue) return;
		const history = this.$project.history;
		const locked = history.$isLocked;
		let grid: Grid;
		if(locked) {
			const prototype = this.$project.design.$prototype[this.$tag].sheet;
			grid = createGrid(this, v, prototype.width, prototype.height);
		} else {
			history.$destruct(this._toMemento());
			const g = this._grid.value;
			grid = createGrid(this, v, g.$renderHeight, g.$renderWidth);
		}

		// Due to the possible flap moving, the actual switching of grid will
		// have to wait until the updates are complete, otherwise there will be
		// glitches.
		this.$project.$onUpdate(() => {
			this._grid.value = grid;
			this._type.value = v;
			if(!locked) {
				history.$construct(this._toMemento());
				history.$fieldChange(this, "type", oldValue, v);
			}
		});
	}

	public get grid(): Grid {
		return this._grid.value;
	}

	public get zoom(): number {
		return this.$zoom;
	}
	public set zoom(v: number) {
		if(v < FULL_ZOOM) v = FULL_ZOOM;
		ZoomController.$zoom(v, this);
	}

	public get $layers(): readonly Container[] {
		return this._layers;
	}

	////////////////////////////////////////////////////////////////////////////
	// Logics
	////////////////////////////////////////////////////////////////////////////

	public $setDesign(design: Design): void {
		this._design.value = design;
	}

	/** The region of the canvas in which this sheet is shown. */
	public get $pane(): Pane {
		return this._pane.value;
	}

	/** The scale of this sheet, in pixels per grid unit. */
	public get $scale(): number {
		return this._scale.value;
	}

	/** Adjust the stroke width etc. when the scale is too small. */
	public get $shrink(): number {
		return getShrink(this.$scale);
	}

	/** Take the square root of the shrink factor for smoother results. */
	public get $smoothShrink(): number {
		return Math.sqrt(this.$shrink);
	}

	/** Whether the given point on the canvas is inside the {@link $pane}. */
	public $paneContains(p: IPoint): boolean {
		return paneContains(this.$pane, p);
	}

	/** Same as {@link $scale}, but regardless of the ongoing transition. */
	public $getScale(): number {
		return getScale(this.$pane, this.$zoom, this._grid.value);
	}

	public canSubdivide(): boolean {
		return this._grid.value.$canSubdivide();
	}

	public subdivide(): void {
		Analytics.event("edit_subdivide");
		if(!this.canSubdivide()) return;
		display.shield(async () => {
			const oldCenter = this.grid.$getResizeCenter();
			this.grid.$setDimension(
				this.grid.$renderWidth * 2, this.grid.$renderHeight * 2
			);
			const newCenter = this.grid.$getResizeCenter();
			this._editor.$transform([
				2, 0, 0, 2,
				newCenter.x - 2 * oldCenter.x, newCenter.y - 2 * oldCenter.y,
			]);
			await this.$project.design.$batchUpdateManager.$updateComplete;
		});
	}

	/**
	 * Rotate the whole sheet, or only the selected objects if any.
	 * Returns `false` if the selected objects cannot fit into the sheet after
	 * the rotation.
	 */
	public rotate(by: Sign): boolean {
		Analytics.event("edit_rotate");
		const targets = this._editor.$getSelectedTargets();
		if(targets.length) {
			return this._transformTargets(targets, [0, by, -by, 0]);
		}
		display.shield(async () => {
			const oldCenter = this.grid.$getCenter();
			const { width, height } = this.grid.toJSON();
			this.grid.$setDimension(height, width);
			const newCenter = this.grid.$getCenter();
			this._editor.$transform([
				0, by, -by, 0,
				newCenter.x - by * oldCenter.y, newCenter.y + by * oldCenter.x,
			]);
			await this.$project.design.$batchUpdateManager.$updateComplete;
		});
		return true;
	}

	/**
	 * Flip the whole sheet, or only the selected objects if any.
	 * Returns `false` if the selected objects cannot fit into the sheet after
	 * the flip (which could happen only for sheets of some shapes).
	 */
	public flip(horizontal: boolean): boolean {
		Analytics.event("edit_flip");
		const targets = this._editor.$getSelectedTargets();
		if(targets.length) {
			return this._transformTargets(
				targets, horizontal ? [-1, 0, 0, 1] : [1, 0, 0, -1]
			);
		}
		display.shield(async () => {
			const { x, y } = this.grid.$getCenter();
			this._editor.$transform(horizontal ?
				[-1, 0, 0, 1, 2 * x, 0] : [1, 0, 0, -1, 0, 2 * y]
			);
			await this.$project.design.$batchUpdateManager.$updateComplete;
		});
		return true;
	}

	/** The dimension of the sheet after rasterization. */
	declare public readonly $imageDimension: ComputedRef<IDimension>;

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private get _imageDimension(): IDimension {
		const s = this.$getScale();
		const { x, y } = this._grid.value.$offset;
		// Extra margin is needed, or the vertices on the boundary will be
		// difficult to click, and the handles won't respond to hovering
		const hitMargin = Math.max(MIN_HIT_MARGIN, HANDLE_EXTENT / s);
		const [width, height] =
			[this._grid.value.$renderWidth, this._grid.value.$renderHeight];
		this.$view.hitArea = new Rectangle(
			x - hitMargin, y - hitMargin,
			width + 2 * hitMargin, height + 2 * hitMargin
		);
		return {
			width: (width + x * 2) * s + MARGIN * 2,
			height: (height + y * 2) * s + MARGIN * 2,
		};
	}

	/**
	 * Rotate or flip the given objects about the center of the bounding box of
	 * their centers, rounded to the grid. If some of them go beyond the sheet,
	 * they are all shifted back by the shortest distance. Returns `false` if
	 * that's impossible, in which case nothing is changed.
	 */
	private _transformTargets(
		targets: readonly TransformTarget[], linear: LinearPart
	): boolean {
		const matrix = getFittedTransform(targets, linear, this.grid);
		if(!matrix) return false;
		display.shield(async () => {
			this._editor.$transform(matrix, true);
			await this.$project.design.$batchUpdateManager.$updateComplete;
		});
		return true;
	}

	private _toMemento(): Memento {
		return [this.$tag, this.toJSON()];
	}

	/**
	 * Adjust the position of the container by the pane and the scrolling
	 * position, and clip it to the pane when the panes are split.
	 */
	private _positioning(): void {
		const pane = this.$pane;
		const { x, y } = this._camera.value;
		this.$view.position.set(x, y);

		// Masking is costly, so we do it only when necessary.
		const split = this._design.value?.split;
		this._frameMask.clear();
		if(split) {
			this._frameMask
				.rect(pane.x, pane.y, pane.width, pane.height).fill(0);
		}
		this._frame.mask = split ? this._frameMask : null;
	}

	/** Draw the border and grid lines. */
	private _drawSheet(): void {
		const s = this.$scale;
		const sh = this.$shrink;
		this.$view.scale.set(s, -s);

		// The size and the origin could be different during resizing
		const grid = this._grid.value;
		const { $size: size, $origin: origin } = this.$resizer;
		this._layers[Layer.sheet].position.set(origin.x, origin.y);
		this._mask.position.set(origin.x, origin.y);

		// Draw border
		this._borderGraphics.clear();
		grid.$drawBorder(this._borderGraphics, size);
		this._borderGraphics.stroke({
			width: style.border.width * sh, color: style.border.color,
		});

		// Draw layer mask
		this._mask.clear();
		grid.$drawBorder(this._mask, size);
		this._mask.fill(0);

		// Draw grid lines
		this._gridGraphics.visible = settings.display.grid;
		if(this._gridGraphics.visible) {
			this._gridGraphics.clear();
			grid.$drawGrid(this._gridGraphics, size);
			this._gridGraphics.stroke({
				width: style.grid.width * sh, color: style.grid.color,
			});
		}
	}
}
