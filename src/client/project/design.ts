import { Container } from "pixi.js";
import { shallowRef } from "vue";

import { Field } from "client/shared/decorators";
import { View } from "client/base/view";
import { display } from "client/screen/display";
import { MOUNTED } from "client/base/mountable";
import { Tree } from "./components/tree/tree";
import { Layout } from "./components/layout/layout";
import { SelectionController } from "client/controllers/selectionController";
import { Flap } from "./components/layout/flap";
import { isTypedArray } from "shared/utils/array";
import { River } from "./components/layout/river";
import { Vertex } from "./components/tree/vertex";
import { Edge } from "./components/tree/edge";
import { BatchUpdateManager } from "./batchUpdateManager";
import { CoreManager } from "./coreManager";
import {
	clipboard, collectSubtrees, getClipboardSource, setClipboard
} from "./components/tree/clipboard";
import { formatEdges, formatFlaps } from "shared/utils/treeString";
import Analytics from "app/services/analyticsService";
import { canSplit } from "app/misc/canSplit";

import type { ITagObject } from "client/shared/interface";
import type { Sheet } from "./components/sheet";
import type { Pane } from "./components/sheetUtil";
import type { Project } from "./project";
import type { UpdateModel } from "core/service/updateModel";
import type { Stretch } from "./components/layout/stretch";
import type { DesignMode, JDesign, JFlap, JSheet, JState, JStretch, JVertex, Memento, NodeId } from "shared/json";

/** The width of the divider between the panes when they are split. */
export const DIVIDER_WIDTH = 6;

//=================================================================
/**
 * {@link Design} is the main object of a {@link Project}.
 */
//=================================================================
export class Design extends View implements ISerializable<JDesign>, ITagObject {

	public readonly $tag = "design";
	public readonly $project: Project;

	private _title!: Field<string>;
	public get title(): string { return this._title.value; }
	public set title(v: string) { this._title.value = v; }

	private _description!: Field<string>;
	public get description(): string { return this._description.value; }
	public set description(v: string) { this._description.value = v; }

	/**
	 * The mode of the active sheet. When the panes are split, both sheets are
	 * shown, and this decides which one is active.
	 */
	private readonly _mode = shallowRef<DesignMode>("tree");
	public get mode(): DesignMode { return this._mode.value; }
	public set mode(v: DesignMode) {
		this._mode.value = v;
		Analytics.modeChanged(this);
	}

	/**
	 * Whether the tree (on the left) and the layout (on the right) are shown
	 * side by side. Not saved with the project. It is suspended while the
	 * screen is too narrow (see {@link canSplit}).
	 */
	private readonly _split = shallowRef(false);
	public get split(): boolean { return this._split.value && canSplit.value; }
	public set split(v: boolean) {
		this._split.value = v;
		// The panes change, so the scrolling positions need to be checked.
		display.scrollView.$updateScrollbar();
	}

	public readonly layout: Layout;
	public readonly tree: Tree;

	public readonly $coreManager: CoreManager;
	public readonly $batchUpdateManager: BatchUpdateManager;

	/**
	 * Prototypes of various objects before they are constructed.
	 *
	 * Currently only three object types are relevant: {@link Flap},
	 * {@link Stretch} and {@link Vertex}.
	 *
	 * It is cleared after each {@link $update}.
	 */
	public readonly $prototype: JDesign;

	constructor(project: Project, json: JDesign, state?: JState) {
		super();
		this.$prototype = json;
		this.$project = project;
		this._title = new Field(this, "title", json.title ?? "");
		this._description = new Field(this, "description", json.description ?? "");
		this._mode.value = json.mode ?? "tree";

		this.$coreManager = new CoreManager(project);
		this.$batchUpdateManager = new BatchUpdateManager(this.$coreManager);

		const view = this.$addRootObject(new Container(), display.designs);
		this.addEventListener(MOUNTED, e => view.visible = e.state);

		this.layout =
			new Layout(project, view, json.layout.sheet, state?.layout);
		this.tree = new Tree(project, view, json.tree, state?.tree);
		this.$addChild(this.layout.$sheet);
		this.$addChild(this.tree.$sheet);
		this.layout.$sheet.$setDesign(this);
		this.tree.$sheet.$setDesign(this);

		this.$reactDraw(this._onModeChanged);
	}

	/** The active sheet, see {@link mode}. */
	public get sheet(): Sheet {
		return this.mode == "layout" ? this.layout.$sheet : this.tree.$sheet;
	}

	/** The sheets currently shown. */
	public get $visibleSheets(): Sheet[] {
		return this.split ?
			[this.tree.$sheet, this.layout.$sheet] :
			[this.sheet];
	}

	/** The region of the canvas for the sheet of the given mode. */
	public $getPane(mode: DesignMode): Pane {
		const { width, height } = display.viewport;
		if(!this.split) return { x: 0, y: 0, width, height };
		// Leave a gap between the panes for the divider
		const left = Math.round((width - DIVIDER_WIDTH) / 2);
		const right = left + DIVIDER_WIDTH;
		return mode == "tree" ?
			{ x: 0, y: 0, width: left, height } :
			{ x: right, y: 0, width: width - right, height };
	}

	/** The visible sheet at the given point on the canvas. */
	public $sheetAt(p: IPoint): Sheet {
		return this.$visibleSheets.find(s => s.$paneContains(p)) ?? this.sheet;
	}

	/**
	 * Make the sheet of the given mode active, without recording it as a mode
	 * change (as it happens whenever the user interacts with the other pane).
	 */
	public $focus(mode: DesignMode): void {
		this._mode.value = mode;
	}

	public toJSON(session?: true): JDesign {
		return {
			title: this.title,
			mode: this.mode,
			description: this.description,
			layout: this.layout.toJSON(session),
			tree: this.tree.toJSON(),
		};
	}

	/** Update using the model returned from the Core. */
	public $update(model: UpdateModel): void {
		this.layout.$cleanUp(model);
		this.tree.$update(model);
		this.layout.$update(model);
	}

	/** Clear {@link $prototype}. */
	public $resetPrototype(): void {
		const { layout, tree } = this.$prototype;
		layout.flaps = [];
		layout.stretches = [];
		tree.nodes = [];
	}

	/** Find the unique object corresponding to the given tag. */
	public $query(tag: string): ITagObject | undefined {
		const { layout, tree } = this;
		if(tag == "design") return this;
		if(tag == "layout") return layout.$sheet;
		if(tag == "layout.g") return layout.$sheet.grid;
		if(tag == "tree") return tree.$sheet;
		if(tag == "tree.g") return tree.$sheet.grid;

		const m = tag.match(/^([a-z]+)(\d+(?:,\d+)*)?(?:\.(.+))?$/);
		if(m) {
			const init = m[1], id = m[2], then = m[3];
			if(init == "s") return layout.$stretches.get(id)!.$query(then);
			if(init == "e") {
				const [a, b] = id.split(",").map(n => Number(n) as NodeId);
				return tree.$edges.get(a, b);
			}

			const n = Number(id) as NodeId;
			if(init == "f") return layout.$flaps.get(n);
			if(init == "v") return tree.$vertices.$get(n);
		}
		return undefined;
	}

	public $addMementos(mementos: Memento[]): void {
		const { layout, tree } = this.$prototype;
		for(const [tag, json] of mementos) {
			const init = tag.substring(0, 1);
			if(tag === "layout" || tag === "tree") {
				this.$prototype[tag].sheet = json as JSheet;
			}
			if(init === "f") layout.flaps.push(json as JFlap);
			if(init === "v") tree.nodes.push(json as JVertex);
			if(init === "s") layout.stretches.push(json as JStretch);
		}
	}

	////////////////////////////////////////////////////////////////////////////
	// Interface methods
	////////////////////////////////////////////////////////////////////////////

	public goToDual(): void {
		const selections = SelectionController.selections;
		if(this.mode == "layout") {
			if(isTypedArray(selections, Flap)) {
				this.layout.$goToDual(selections);
			} else if(selections[0] instanceof River) {
				this.layout.$goToDual(selections[0]);
			}
		} else {
			if(isTypedArray(selections, Vertex)) {
				this.tree.$goToDual(selections);
			} else if(selections[0] instanceof Edge) {
				this.tree.$goToDual(selections[0]);
			}
		}
	}

	public async delete(): Promise<void> {
		const selections = SelectionController.selections;
		if(this.mode == "layout") {
			if(isTypedArray(selections, Flap)) {
				const vertices = selections.map(f => f.$vertex);
				const promise = this.tree.$vertices.$delete(vertices);
				SelectionController.clear(); // order matters here
				await promise;
			}
		} else {
			if(isTypedArray(selections, Vertex)) {
				await this.tree.$vertices.$delete(selections);
			}
		}
	}

	public get canCopy(): boolean {
		return this.mode == "tree" &&
			isTypedArray(SelectionController.selections, Vertex);
	}

	public get canPaste(): boolean {
		const selections = SelectionController.selections;
		return this.mode == "tree" && selections.length == 1 &&
			selections[0] instanceof Vertex &&
			this.tree.$vertices.$canPaste(clipboard.value);
	}

	/**
	 * Copy the selected subtrees that are connected to the rest of the tree
	 * by exactly one edge, and select the copied part only.
	 * @returns Whether anything is copied.
	 */
	public copy(): boolean {
		if(!this.canCopy) return false;
		const vertices = SelectionController.selections as Vertex[];
		const ids = new Set(vertices.map(v => v.id));
		const result = collectSubtrees(this.tree, ids);
		if(!result.subtrees.length) return false;
		setClipboard(result.subtrees, this.$project.id);
		Analytics.event("edit_copy");
		SelectionController.clear();
		for(const id of result.ids) {
			SelectionController.$toggle(this.tree.$vertices.$get(id)!, true);
		}
		return true;
	}

	/**
	 * Delete the selected vertices as in {@link delete},
	 * and copy the subtrees that are actually deleted.
	 * @returns Whether anything is cut.
	 */
	public async cut(): Promise<boolean> {
		if(!this.canCopy) return false;
		const vertices = SelectionController.selections as Vertex[];
		const subtrees = await this.tree.$vertices.$cut(vertices);
		if(!subtrees.length) return false;
		setClipboard(subtrees, this.$project.id);
		Analytics.event("edit_cut");
		return true;
	}

	/** Paste the copied subtrees under the selected vertex. */
	public async paste(): Promise<void> {
		if(!this.canPaste) return;
		Analytics.event("edit_paste", {
			data1: getClipboardSource(this.$project.id),
		});
		const vertex = SelectionController.selections[0] as Vertex;
		await this.tree.$vertices.$paste(vertex, clipboard.value);
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private _onModeChanged(): void {
		const mode = this.mode;
		const split = this.split;
		this.layout.$sheet.$toggle(split || mode === "layout");
		this.tree.$sheet.$toggle(split || mode === "tree");
		if(mode === "layout") this.layout.$flaps.$sync.clear();
	}

	////////////////////////////////////////////////////////////////////////////
	// Debug methods
	////////////////////////////////////////////////////////////////////////////

	/// #if DEBUG
	/* istanbul ignore next: debug */
	public createTestCase(): void {
		const edges = formatEdges(this.tree.toJSON().edges);
		const flaps = formatFlaps(this.layout.toJSON().flaps);
		console.log(`parseTree(\n\t"${edges}",\n\t"${flaps}"\n);`);
	}
	/// #endif
}
