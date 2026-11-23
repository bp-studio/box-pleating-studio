import { shallowRef } from "vue";

import { View } from "./view";
import { hitMap } from "client/screen/controlEventBoundary";
import { display } from "client/screen/display";

import type { SelectionController } from "client/controllers/selectionController";
import type { Project } from "client/project/project";
import type { ITagObject } from "client/shared/interface";
import type { Sheet } from "client/project/components/sheet";
import type { Container, IHitArea } from "pixi.js";

type ControlType = "Flap" | "Vertex" | "River" | "Edge" | "Stretch" | "Device";

//=================================================================
/**
 * {@link Control} is a {@link View} that can be selected.
 */
//=================================================================
export abstract class Control extends View implements ITagObject {

	public abstract readonly $tag: string;
	public readonly $project: Project;

	/** The {@link Sheet} on which this control lives. */
	public readonly $sheet: Sheet;

	/**
	 * Return the type string of this object.
	 *
	 * Consider the possibility of mangling the code,
	 * we don't use the name of the constructor here,
	 * and instead ask for the derived classes to implement this field.
	 */
	public abstract readonly type: ControlType;

	/**
	 * The priority of selection. Larger ones go first.
	 * If it is set to infinity, it will force all other {@link Control}s
	 * with finite priority to be unselectable.
	 */
	public abstract readonly $priority: number;

	private readonly _selected = shallowRef(false);
	private readonly _hovered = shallowRef(false);

	/** Whether the counterpart (see {@link $getDual}) is hovered. */
	private readonly _dualHovered = shallowRef(false);

	/** Whether the counterpart (see {@link $getDual}) is selected. */
	private readonly _dualSelected = shallowRef(false);

	/** The counterpart that is highlighted because of the hovering of self. */
	private _highlightedDual: Control | undefined;

	/** The cursor style to use when the object is selected. */
	public $selectedCursor: string = "move";

	/** The {@link Container} for hit testing. */
	private _hitObject?: Container;

	constructor(sheet: Sheet) {
		super();
		this.$project = sheet.$project;
		this.$sheet = sheet;

		sheet.$controls.add(this);
		this._onDestruct(() => {
			sheet.$controls.delete(this);
			this._setHovered(false);
		});
	}

	/**
	 * Whether the {@link Control} is selected.
	 *
	 * Note that in most cases this property should not be manipulated directly,
	 * but instead use {@link SelectionController} to toggle it.
	 * The only exceptions are the "goToDual" methods.
	 */
	public get $selected(): boolean {
		return this._selected.value;
	}
	public set $selected(v: boolean) {
		if(this._hitObject) this._hitObject.cursor = v ? this.$selectedCursor : "pointer";
		this._selected.value = v;
	}

	/**
	 * Whether self is drawn as selected, that is, self is selected, or its
	 * counterpart is selected when the panes are split (in which case both
	 * are shown). Only the former counts as a selection for the operations.
	 */
	public get $appearsSelected(): boolean {
		return this._selected.value || this._dualSelected.value;
	}

	/** See {@link $appearsSelected}, managed by {@link SelectionController}. */
	public $setDualSelected(v: boolean): void {
		this._dualSelected.value = v;
	}

	/** Whether self can be selected together with another {@link Control}. */
	public $selectableWith(c: Control): boolean { return false; }

	/**
	 * Whether self can be reselected after the given {@link Control}.
	 *
	 * When a {@link Flap} is selected, if the user immediately drags on a
	 * region overlapped by the flap and a relevant {@link Device}, such
	 * interaction is not interpreted as dragging the flap, but as dragging the
	 * device. Therefore, when such dragging happens, we need to immediately
	 * select the device instead. Such behavior is known as "reselection".
	 */
	public $reselectableAfter(c: Control): boolean { return false; }

	protected $setupHit(object: Container, hitArea?: IHitArea): void {
		this._hitObject = object;
		hitMap.set(object, this);
		object.eventMode = "static";
		object.cursor = "pointer";
		if(hitArea) object.hitArea = hitArea;
		object.on("mouseenter", () => this._setHovered(true));
		object.on("mouseleave", () => this._setHovered(false));
		object.on("mousedown", () => display.canvas.style.cursor = this.$selectedCursor);
	}

	/**
	 * Whether self is hovered, or its counterpart is hovered when the panes
	 * are split (in which case both are shown).
	 */
	protected get $hovered(): boolean {
		return this._hovered.value || this._dualHovered.value;
	}

	/**
	 * The counterpart of self in the other view, if any.
	 * The mapping is the same as that of "go to dual".
	 */
	public $getDual(): Control | undefined {
		return undefined;
	}

	private _setHovered(hovered: boolean): void {
		this._hovered.value = hovered;

		// The counterpart could have changed, so we always reset it first.
		if(this._highlightedDual) {
			this._highlightedDual._dualHovered.value = false;
			this._highlightedDual = undefined;
		}
		if(!hovered || !this.$project.design.split) return;
		const dual = this.$getDual();
		if(!dual) return;
		dual._dualHovered.value = true;
		this._highlightedDual = dual;
	}
}
