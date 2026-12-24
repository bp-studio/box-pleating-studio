import ProjectService from "./services/projectService";
import { DragController } from "./controllers/dragController";
import { ProjectController } from "./controllers/projectController";
import { SelectionController } from "./controllers/selectionController";
import { display } from "./screen/display";
import { Interaction } from "./services/interaction";
import { ScrollController } from "./controllers/scrollController";
import { Migration } from "./patches";
import { parseEdges, parseFlaps } from "shared/utils/treeString";
import { Flap } from "./project/components/layout/flap";

import type { Draggable } from "./base/draggable";
import type { IDragController } from "./controllers/dragController";
import type { ISelectionController } from "./controllers/selectionController";
import type HistoryManager from "./project/changes/history";
import type { DesignMode, JSheet } from "shared/json";
import type { VisibleHandle } from "./project/components/handles";

export const projects = ProjectController;
export const drag: IDragController = DragController;
export const selection: ISelectionController = SelectionController;

export { svg } from "./svg";
export { png, copyPNG, beforePrint } from "./screen/rasterizer";

export { style } from "./services/styleService";
export { mouseCoordinates } from "./services/interaction";
export { options } from "./options";
export { plugins } from "./plugins";
export { isContextLost, shouldTakeOverContextHandling } from "./screen/contextManager";

export async function init(): Promise<void> {
	await display.$init();
	await scheduler.yield();
	Interaction.$init();
	SelectionController.$init();
	ScrollController.$init();
}

export const setInteractive = display.$setInteractive;
export const nextTick = display.appNextTick;

/** Used for Playwright testing. */
export function resolveCoordinate(p: IPoint, mode?: DesignMode): IPoint {
	const design = ProjectService.project.value?.design;
	const sheet = mode ? design?.[mode].$sheet : ProjectService.sheet.value;
	if(!sheet) return { x: NaN, y: NaN };
	const rect = display.canvas.getBoundingClientRect();
	const global = sheet.$view.toGlobal(p);
	return { x: rect.left + global.x, y: rect.top + global.y };
}

////////////////////////////////////////////////////////////////////////////////
// History operations
////////////////////////////////////////////////////////////////////////////////

function getHistory(): HistoryManager | undefined {
	return ProjectService.project.value?.history;
}

export const history = {
	get canUndo() {
		return getHistory()?.$canUndo ?? false;
	},
	get canRedo() {
		return getHistory()?.$canRedo ?? false;
	},
	// History navigation is ignored in the middle of dragging,
	// just as most graphics editors do.
	undo() {
		if(!DragController.isDragging.value) getHistory()?.$undo();
	},
	redo() {
		if(!DragController.isDragging.value) getHistory()?.$redo();
	},
	notify() {
		getHistory()?.$notifySave();
	},
	notifyAll() {
		ProjectController.all().forEach(p => p.history.$notifySave());
	},
};

////////////////////////////////////////////////////////////////////////////////
// e2e methods
////////////////////////////////////////////////////////////////////////////////

export async function waitForUpdate(): Promise<void> {
	const proj = projects.current.value;
	if(!proj) return;
	await proj.design.$batchUpdateManager.$updateComplete;
}

export function getSelectionTag(): string | undefined {
	return selection.selections[0]?.$tag;
}

export function getX(): number {
	return (selection.selections[0] as Draggable)?.$location.x ?? NaN;
}

export function getVertices(): Record<number, IPoint> {
	const result: Record<number, IPoint> = {};
	const proj = projects.current.value;
	if(proj) {
		for(const v of proj.design.tree.$vertices) {
			result[v.id] = { ...v.$location };
		}
	}
	return result;
}

export function getFlap(i: number) {
	const flaps = projects.current.value?.design.layout.$flaps ?? [];
	return [...flaps].find(f => f.id == i)?.toJSON();
}

/** The visible resize handles of all flaps, in grid coordinates. */
export function getHandles(): VisibleHandle[] {
	const flaps = projects.current.value?.design.layout.$flaps ?? [];
	return [...flaps].flatMap(f => f.$handles.$getVisible());
}

/** The draggable resize handles of the active sheet, in grid coordinates. */
export function getSheetHandles(): VisibleHandle[] {
	return ProjectService.sheet.value?.$resizer.$getDraggable() ?? [];
}

/** The scale of the active sheet, including the ongoing transition. */
export function getScale(): number {
	return ProjectService.sheet.value?.$scale ?? NaN;
}

/** The direction of the focused handle of the flap or the sheet, if any. */
export function getFocusedHandle(): IPoint | null {
	const c = selection.selections[0];
	if(c && !Flap.$isFlap(c)) return null;
	const target = c ?? ProjectService.sheet.value?.$resizer;
	const h = target?.$handles.$focused.value;
	return h ? { x: h.x, y: h.y } : null;
}

/** The radius of the selected flap. */
export function getRadius(): number {
	const c = selection.selections[0];
	return c && Flap.$isFlap(c) ? c.radius : NaN;
}

export function getSheet(mode: DesignMode): JSheet | undefined {
	return projects.current.value?.design[mode].$sheet.toJSON();
}

////////////////////////////////////////////////////////////////////////////////
// Debug methods
////////////////////////////////////////////////////////////////////////////////

/// #if DEBUG
export function createTestCase(): void {
	const proj = projects.current.value;
	if(proj) proj.design.createTestCase();
}

export function simulateContextLoss(): void {
	const context = display.canvas.getContext("webgl2");
	context?.getExtension("WEBGL_lose_context")?.loseContext();
}

/**
 * Open a project from the same format as `parseTree` in the tests (which is
 * also the output of {@link createTestCase}), for inspecting the test cases.
 *
 * @param edges For example `"(0,1,9),(0,2,1)"`, as `(n1,n2,length)`.
 * @param flaps For example `"(1,0,0,0,0),(2,5,9,0,0)"`, as
 * `(id,x,y,width,height)`.
 */
export async function parseTree(edges: string, flaps: string): Promise<void> {
	const jEdges = parseEdges(edges);
	const jFlaps = parseFlaps(flaps);

	// Move the flaps into the sheet
	const minX = Math.min(0, ...jFlaps.map(f => f.x));
	const minY = Math.min(0, ...jFlaps.map(f => f.y));
	for(const f of jFlaps) {
		f.x -= minX;
		f.y -= minY;
	}

	const project = Migration.$getSample();
	const { design } = project;
	design.title = "parseTree";
	design.mode = "layout";
	design.layout.flaps = jFlaps;
	design.layout.sheet.width = Math.max(...jFlaps.map(f => f.x + f.width));
	design.layout.sheet.height = Math.max(...jFlaps.map(f => f.y + f.height));
	design.tree.edges = jEdges;
	const ids = new Set(jEdges.flatMap(e => [e.n1, e.n2]));
	const columns = 8, spacing = 2;
	design.tree.nodes = [...ids].map((id, i) => ({
		id, name: "",
		x: i % columns * spacing,
		y: Math.floor(i / columns) * spacing,
	}));

	const { default: Workspace } = await import("app/services/workspaceService");
	await Workspace.open(project as Pseudo<typeof project>, "file");
	Workspace.selectLast();
}
/// #endif
