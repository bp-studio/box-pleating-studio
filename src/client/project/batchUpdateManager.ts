import { getOrSetEmptyArray } from "shared/utils/map";
import Analytics from "app/services/analyticsService";

import type { UpdateRequest } from "core/controller/designController";
import type { CoreManager } from "./coreManager";
import type { Flap } from "./components/layout/flap";
import type { Edge } from "./components/tree/edge";

//=================================================================
/**
 * {@link BatchUpdateManager} controls batch update of flaps and edges.
 * This is one rather complicated part of the architecture.
 * There are two issues we're solving here:
 *
 * 1. The user could manipulate multiple flaps and even edges in one operation.
 * 2. The user could very rapidly trigger changes, say during dragging.
 *
 * To handle the first issue, we use {@link _updatePromise} to wait until
 * all objects are manipulated, and then we process them all in {@link _flush}.
 * For the second issue, we use a {@link CoreManager} to control the callings.
 */
//=================================================================
export class BatchUpdateManager {
	/** The flaps that are about to be updated, and their update actions. */
	private readonly _pendingFlaps = new Map<Flap, Action[]>();

	/** The current {@link Promise} for flap updating process. */
	private _updatePromise: Promise<void> | undefined;

	/** The edges that are about to be updated. */
	private readonly _pendingEdges = new Set<Edge>();

	/**
	 * Whether any flap update has been sent to the Core in dragging mode since
	 * the last {@link $takeDraggedFlaps}() call. If so, the Core has started
	 * caching stretches and repositories, and needs to be notified when the
	 * dragging ends. This happens not only when dragging flaps, but also when
	 * dragging new vertices in tree mode, which sync their flaps.
	 */
	private _draggedFlaps: boolean = false;

	private readonly _core: CoreManager;

	constructor(core: CoreManager) {
		this._core = core;
	}

	////////////////////////////////////////////////////////////////////////////
	// Public methods
	////////////////////////////////////////////////////////////////////////////

	/** Register an update operation for a {@link Flap}. */
	public $addFlap(flap: Flap, action: Action): Promise<void> {
		getOrSetEmptyArray(this._pendingFlaps, flap).push(action);
		return this._setupPromise();
	}

	/** Register an update for an {@link Edge}. */
	public $addEdge(edge: Edge): Promise<void> {
		this._pendingEdges.add(edge);
		return this._setupPromise();
	}

	/** Whether there are updates waiting to be sent to the Core. */
	public get $isPending(): boolean {
		return this._updatePromise !== undefined;
	}

	/**
	 * Return a {@link Promise} that resolves when all updates are completed.
	 */
	public get $updateComplete(): Promise<void> {
		return (this._updatePromise || Promise.resolve())
			.then(() => this._core.$updating);
	}

	/**
	 * Return whether any flap update has been sent in dragging mode,
	 * and reset the record.
	 */
	public $takeDraggedFlaps(): boolean {
		const result = this._draggedFlaps;
		this._draggedFlaps = false;
		return result;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private members
	////////////////////////////////////////////////////////////////////////////

	private _setupPromise(): Promise<void> {
		if(this._updatePromise === undefined) {
			const stack = new Error().stack || "";
			this._updatePromise =
				this._core.$prepare().then(() => this._flush(stack));
		}
		return this._updatePromise;
	}

	private _flush(stack: string): Promise<void> {
		const project = this._core.$project;
		this._updatePromise = undefined;
		const request: UpdateRequest = {
			flaps: [],
			edges: [],
			dragging: project.$isDragging,
			stretches: project.design.$prototype.layout.stretches,
		};
		for(const e of this._pendingEdges) {
			request.edges.push(e.toJSON());
			// The flaps are drawn by what is sent to the Core.
			const dual = e.$getDual();
			if(dual?.type == "Flap") (dual as Flap).$updateDrawRadius();
		}
		for(const [f, actions] of this._pendingFlaps) {
			request.flaps.push(f.$updateDrawParams());
			for(const action of actions) action();
		}
		if(request.dragging && request.flaps.length) this._draggedFlaps = true;
		this._pendingFlaps.clear();
		this._pendingEdges.clear();
		const start = performance.now();
		return this._core.$run(stack, c => c.design.update(request))
			.then(() => Analytics.coreUpdate(performance.now() - start));
	};
}
