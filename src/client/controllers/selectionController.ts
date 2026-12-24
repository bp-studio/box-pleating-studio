import { computed, shallowReactive, shallowRef, watch, watchEffect } from "vue";
import { Graphics, Rectangle } from "pixi.js";

import { Draggable } from "client/base/draggable";
import { $isTouch } from "./share";
import { display } from "client/screen/display";
import ProjectService from "client/services/projectService";
import { CursorController } from "./cursorController";
import { Independent } from "client/base/independent";
import Analytics from "app/services/analyticsService";
import { clampToPane } from "client/project/components/sheetUtil";

import type { MTEvent } from "./share";
import type { Control } from "client/base/control";
import type { DragSelectable } from "client/base/draggable";
import type { ComputedRef } from "vue";

export interface ISelectionController {
	readonly selections: readonly Control[];
	readonly draggables: ComputedRef<Draggable[]>;
	selectAll(): void;
	clear(): void;
}

interface HitStatus {
	/**
	 * The current selected {@link Control} (last one if multiple are selected).
	 */
	current: Control | null;

	/** The next unselected {@link Control} in the stacking. */
	next: Control | null;
}

/**
 * Overly narrowed rectangle can cause trouble in Pixi,
 * so we put a lower limit.
 */
const MIN_WIDTH = 0.5;

const TOUCH_THRESHOLD = 20;
const MOUSE_THRESHOLD = 5;
const COLOR = 0x6699ff;
const ALPHA = 0.2;

//=================================================================
/**
 * {@link SelectionController} manages the selection logics of {@link Control}s.
 *
 * The selection logic of BP Studio is slightly more complicated
 * than most graphical editors. In most of them, selectable objects are
 * stacked in layers, and clicking will only select the top most object.
 * In contrast, BP Studio doesn't have the notion of stacking ordering
 * from the UI perspective, so instead it allows the user to click at
 * overlapping objects in such a way that the selection moves from one
 * to the next as the clicking repeats (see {@link $processNext}).
 */
//=================================================================

export namespace SelectionController {

	/**
	 * The flag {@link possiblyReselect} indicates that we are in a situation
	 * that might qualify as reselection. See
	 * {@link Control.$reselectableAfter}.
	 */
	let possiblyReselect: boolean = false;

	let statusCache: HitStatus = { current: null, next: null };

	const establishedSelections: Set<DragSelectable> = new Set();

	let dragSelectables: DragSelectable[];

	let view: Graphics;

	/**
	 * Whether drag-selection is in progress. It is reactive, as the resize
	 * handles of the flaps are hidden in the meantime.
	 */
	export const $isDragSelecting = shallowRef(false);

	export function $init(): void {
		// Creates the drag selection view.
		// Since it is just a rectangle, there's no need for SmoothGraphics
		view = new Graphics();
		view.visible = false;
		display.ui.addChild(view);

		watch(ProjectService.sheet, sheet => {
			selections.length = 0;
			if(!sheet) return;
			for(const c of sheet.$controls) {
				if(c.$selected) selections.push(c);
			}
		});

		watchEffect(syncDualSelections);
	}

	/** The counterparts drawn as selected, see {@link syncDualSelections}. */
	let dualSelections: Control[] = [];

	/**
	 * When the panes are split, the counterparts (see {@link Control.$getDual})
	 * of the selected {@link Control}s are drawn as selected as well.
	 * This also applies during drag-selection, as the selections are updated
	 * along the way.
	 */
	function syncDualSelections(): void {
		for(const c of dualSelections) c.$setDualSelected(false);
		dualSelections = [];
		if(!ProjectService.project.value?.design.split) return;
		for(const c of selections) {
			const dual = c.$getDual();
			if(!dual) continue;
			dual.$setDualSelected(true);
			dualSelections.push(dual);
		}
	}

	export const selections: Control[] = shallowReactive([]);

	export const draggables = computed(() =>
		selections.filter(
			(c: Control): c is Draggable => c instanceof Draggable
		)
	);

	/** Clear all selections (with perhaps one exception). */
	export function clear(except?: Control): void {
		selections.forEach(c => {
			if(c !== except) c.$selected = false;
		});
		selections.length = 0;
		if(except?.$selected) selections.push(except);
	}

	/**
	 * Replace the selections by their counterparts (see
	 * {@link Control.$getDual}), which are already drawn as selected when the
	 * panes are split. This happens when the user moves on to the other pane,
	 * so that the counterparts can be dragged together right away.
	 */
	export function $selectDuals(): void {
		const duals = new Set<Control>();
		for(const c of selections) {
			const dual = c.$getDual();
			if(dual) duals.add(dual);
		}
		clear();
		for(const dual of duals) trySelect(dual);
	}

	export function selectAll(): void {
		const sheet = ProjectService.sheet.value;
		if(!sheet) return;
		for(const c of sheet.$controls) $toggle(c, c instanceof Independent);
	}

	/** Handles hit, and compares if the selection state remains the same. */
	export function $compare(event: TouchEvent): boolean {
		const oldSel = draggables.value.concat();
		$process(event);
		const newSel = draggables.value.concat();
		if(oldSel.length != newSel.length) return false;
		for(const o of oldSel) if(!newSel.includes(o)) return false;
		return true;
	}

	export function $touchOnSelectedDraggable(): boolean {
		const { current } = getStatus();
		return current instanceof Draggable;
	}

	/**
	 * Process a clicking event, and return whether we are in a state that
	 * should initialize dragging.
	 */
	export function $process(event: MTEvent, ctrlKey?: boolean): boolean {
		if(event instanceof MouseEvent) {
			ctrlKey ??= event.ctrlKey || event.metaKey;
		}
		const { current, next } = getStatus();

		// Selection logic for mouse click
		if(!ctrlKey) {
			if(!current) clear();
			if(!current && next) trySelect(next);
			/// #if DEBUG
			if(selections.length == 1) console.log("selected: " + selections[0].$tag);
			/// #endif
			return Boolean(current || next);
		} else {
			if(next || current) Analytics.input("select", "ctrl");
			if(next) {
				return trySelect(next);
			} else if(current) {
				// For ctrl + click, drag only when selection is added
				const newState = !current.$selected;
				$toggle(current, newState);
				return newState;
			}
			return false;
		}
	}

	/** After repeated click, select the next overlapping {@link Control}. */
	export function $processNext(): void {
		const { current, next } = statusCache;
		const project = ProjectService.project.value;
		if(project && !project.$isDragging) {
			if(current && next) {
				// Clicking repeatedly to reach the overlapped one
				Analytics.input("select", "cycle");
				clear();
			}
			if(current && !next) clear(current);
			if(next) trySelect(next);
		}
	}

	/** See {@link Control.$reselectableAfter}. */
	export function $tryReselect(event: MTEvent): boolean {
		if(!possiblyReselect) return false;

		clear();
		$process(event, false);
		possiblyReselect = false;
		return true;
	}

	/**
	 * End drag-selection and returns if drag-selection was in progress.
	 *
	 * @param cancel Should we cancel the selection already made
	 */
	export function $endDrag(cancel?: boolean): boolean {
		const result = view.visible;
		if(result && cancel) clear();
		view.visible = false;
		$isDragSelecting.value = false;
		display.$setInteractive(true);
		establishedSelections.clear();
		dragSelectables = [];
		return result;
	}

	export function $processDragSelect(event: MTEvent): boolean {
		const { point, downPoint, dist } =
			CursorController.$displacement(event);
		const sheet = ProjectService.sheet.value!;
		const ctrl = event.ctrlKey || event.metaKey;
		// Initialization
		if(!view.visible) {
			// Must drag to a certain distance to trigger drag-selection.
			if(dist < ($isTouch(event) ? TOUCH_THRESHOLD : MOUSE_THRESHOLD)) {
				return false;
			}
			if(ctrl) {
				// Keep a record of established selections
				for(const control of selections.concat()) {
					const c = control as DragSelectable;
					if(c.$anchor) establishedSelections.add(c);
					else $toggle(c, false);
				}
			} else {
				clear();
			}
			Analytics.input("select", "box");
			view.visible = true;
			$isDragSelecting.value = true;
			display.$setInteractive(false);
			dragSelectables = [...sheet.$controls].filter(
				(c: Control): c is DragSelectable =>
					Boolean((c as DragSelectable).$anchor)
			);
		}

		// The rectangle is drawn only in the pane where it starts. Like the
		// part beyond the canvas, the part beyond the pane still selects the
		// objects there, so that those near the edges can be selected easily.
		// It is drawn one pixel beyond the pane, so that its border is hidden
		// (under the divider), showing that it continues beyond the pane.
		const { x, y, width, height } = sheet.$pane;
		const drawArea =
			{ x: x - 1, y: y - 1, width: width + 2, height: height + 2 };
		drawRect(getRect(downPoint, clampToPane(drawArea, point)));

		// Calculate the corresponding coordinates of the rectangle.
		const bounds = getRect(downPoint, point);
		const matrix = sheet.$view.localTransform;
		const pt = matrix.applyInverse({ x: bounds.left, y: bounds.bottom });
		const rect = new Rectangle(
			pt.x, pt.y, bounds.width / matrix.a, bounds.height / matrix.a
		);

		// Check selected objects (linear search is good enough for the moment).
		for(const ds of dragSelectables) {
			$toggle(ds,
				// must hold ctrl to have this behavior
				ctrl && establishedSelections.has(ds) ||
				rect.contains(ds.$anchor.x, ds.$anchor.y)
			);
		}
		return true;
	}

	/** The rectangle (on the canvas) spanned by the two points. */
	function getRect(downPoint: IPoint, point: IPoint): Rectangle {
		let w = Math.abs(downPoint.x - point.x);
		let h = Math.abs(downPoint.y - point.y);
		if(w < MIN_WIDTH) w = MIN_WIDTH;
		if(h < MIN_WIDTH) h = MIN_WIDTH;
		return new Rectangle(
			Math.min(downPoint.x, point.x),
			Math.min(downPoint.y, point.y),
			w, h
		);
	}

	/** Draws the rectangle */
	function drawRect(rect: Rectangle): void {
		view.clear()
			.rect(rect.x, rect.y, rect.width, rect.height)
			.fill({ color: COLOR, alpha: ALPHA })
			.stroke({ width: 1, color: COLOR });
	}

	export function $toggle(c: Control, selected: boolean): void {
		if(c.$selected == selected) return;
		c.$selected = selected;
		if(selected) selections.push(c);
		else selections.splice(selections.indexOf(c), 1);
	}

	function getStatus(): HitStatus {
		let current: Control | null = null;
		let next: Control | null = null;

		// Find all Controls at the hit position
		const sheet = ProjectService.sheet.value!;
		const downPoint = CursorController.$getDown();
		const controls = display.boundary.$hitTestAll(sheet, downPoint);

		// Find the three critical Controls
		const first = controls[0];
		for(const o of controls) {
			if(o.$selected) current = o;
			else if(current && !next) next = o;
		}
		if(!next && first && !first.$selected) next = first;

		possiblyReselect = false;
		if(current) {
			const that = current;
			const p = current.$priority;
			const reselectable = controls.some(
				c => c.$priority > p && c.$reselectableAfter(that)
			);
			if(reselectable) {
				possiblyReselect = true;
			}
		}

		return statusCache = { current, next };
	}

	/**
	 * Try to add a control to the current selection,
	 * and return if it was successful.
	 */
	function trySelect(c: Control): boolean {
		if(
			!c.$selected &&
			(selections.length == 0 || selections[0].$selectableWith(c))
		) {
			c.$selected = true;
			selections.push(c);
			return true;
		}
		return false;
	}
}
