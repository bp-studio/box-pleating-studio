import { shallowRef } from "vue";

import { deepAssign } from "shared/utils/clone";
import { Mountable } from "client/base/mountable";
import { Migration } from "client/patches";
import { Design } from "./design";
import HistoryManager from "./changes/history";
import { options } from "client/options";
import { callWorker } from "app/utils/workerUtility";
import { isIOS, isLowEndDevice } from "app/shared/constants";
import { isSoftwareRendering } from "app/utils/gpuUtility";
import { getFrameRate } from "app/utils/frameRateUtility";

import type { Route, CoreResponse, ErrorResponse, CoreRequest } from "core/routes";
import type { CoreCallRecord, CoreError, JProject, JProjectLike, ProjId } from "shared/json";
import type { UpdateModel } from "core/service/updateModel";

/**
 * It seems that iOS more often triggers computation timeout errors,
 * so we use a larger value here.
 */
const SLOW_TIMEOUT = 6000;
const NORMAL_TIMEOUT = 3000;
const CORE_TIMEOUT = isIOS || isLowEndDevice ? SLOW_TIMEOUT : NORMAL_TIMEOUT;

/**
 * The routes (in the form `controller.action`) without the timeout. They could
 * take long for large designs, and they are invoked on demand by the user,
 * who is waiting for the result anyway.
 */
const UNTIMED_ROUTES: ReadonlySet<string> = new Set(["layout.getCP"]);

/**
 * Designs with more flaps than this are not timed. The timeout is meant to
 * guard against infinite loops or pattern searching that takes too long, which
 * are local issues not related to the scale of the design. Real designs rarely
 * go beyond around a hundred flaps, and beyond this it is most likely a stress
 * test, where the slowness is expected and not our concern.
 */
const MAX_TIMED_FLAPS = 256;

/** The number of recent Core requests kept for error reports. */
const MAX_CALL_RECORDS = 50;

/**
 * Id starts from 1 to ensure true values.
 */
let nextId = 1;

export function getNextId(): ProjId {
	return nextId++ as ProjId;
}

//=================================================================
/**
 * {@link Project} manages {@link Design} and other objects associated with it.
 */
//=================================================================
export class Project extends Mountable implements ISerializable<JProject> {

	public static $onFatalError: Action;

	public readonly id: ProjId;
	public readonly design: Design;
	public readonly history: HistoryManager;

	/**
	 * A type-safe {@link Proxy} object that provides access to all Core
	 * controllers and actions.
	 *
	 * This proxy system offers several key benefits:
	 * - **Full type safety**: All controller methods are properly typed with
	 *   IntelliSense support
	 * - **Automatic Promise wrapping**: Synchronous Core methods become async
	 *   Client calls
	 * - **Dynamic API generation**: Controllers and actions are created
	 *   on-demand via proxy
	 * - **Runtime validation**: Invalid controller/action calls throw
	 *   descriptive errors
	 *
	 * @example
	 * ```typescript
	 * // All calls are fully typed and validated
	 * await project.$core.design.init(designPrototype);
	 * await project.$core.tree.addVertex(x, y);
	 * await project.$core.layout.updateConfiguration(config);
	 * ```
	 *
	 * Most routes return a {@link Promise} that resolves after
	 * {@link Design.$update} completes, ensuring the UI is updated before the
	 * Promise resolves. Some routes may return direct values.
	 *
	 * @see {@link Route} - The complete type definition for available
	 * controllers
	 * @see {@link RouteMap} - The source mapping of controllers to their
	 * implementations
	 */
	public readonly $core: Route;

	private readonly _worker: Worker;

	/** Whether self has been initialized. */
	private _initialized: boolean = false;

	/** Indicating that we're in a fatal error state. */
	private _fatal: boolean = false;

	private readonly _updateCallbacks: Action[] = [];
	private _updateCallbackTimeout: number | undefined;

	/**
	 * The number of the updates from the Core, which can be used for detecting
	 * changes of the design (for example, for caching).
	 */
	public $updateCount: number = 0;

	/** The number of the callings to the Core in progress. */
	private _pendingCalls: number = 0;

	private readonly _returnCallbacks: Action[] = [];

	/** The most recent completed Core requests (for error reports). */
	private readonly _callRecords: CoreCallRecord[] = [];

	/**
	 * Whether the user is performing dragging on the current {@link Project}.
	 * This is made {@link shallowRef} as {@link HistoryManager.isModified}
	 * depends on it.
	 */
	private readonly _isDragging = shallowRef(false);
	public get $isDragging(): boolean { return this._isDragging.value; }
	public set $isDragging(v: boolean) { this._isDragging.value = v; }

	/**
	 * Resolves when the last dragging is finalized, that is, when
	 * {@link $isDragging} is set back to `false` after all the updates
	 * of the dragging are completed (see `DragController.$dragEnd()`).
	 */
	public $dragFinalized: Promise<void> = Promise.resolve();

	constructor(json: JProjectLike, worker: Worker) {
		// Projects are all inactive on construction.
		// It will become active when selected later (see ProjectService)
		super(false);
		this.id = getNextId();
		const jProject = deepAssign(Migration.$getSample(), json);

		this.history = new HistoryManager(this, jProject.history);
		this.design = new Design(this, jProject.design, jProject.state);
		this.$addChild(this.design);

		this._worker = worker;
		this.$core = this.$createCoreProxy();

		this._onDestruct(() => this._worker.terminate());
	}

	/** Initialization. */
	public async $initialize(): Promise<Project> {
		/// #if DEBUG
		if(!this._initialized) console.time("First render #" + this.id);
		/// #endif

		await this.$core.design.init(this.design.$prototype);

		// Wait for rendering to complete.
		// Originally `Vue.nextTick()` was used here, but it is later
		// discovered that such an approach will lead to memory leaks.
		await scheduler.yield();

		/// #if DEBUG
		if(!this._initialized) console.timeEnd("First render #" + this.id);
		/// #endif

		this._initialized = true;
		return this;
	}

	public toJSON(session?: true): JProject {
		return {
			version: Migration.$getCurrentVersion(),
			design: this.design.toJSON(session),
			history: session && this.history.toJSON(),
			state: session && {
				tree: this.design.tree.$sheet.$getViewport(),
				layout: this.design.layout.$sheet.$getViewport(),
			},
		};
	}

	/**
	 * Setup a one-time callback after the update routine
	 * (and before flushing the history).
	 * If the Core is not invoked in the current round,
	 * the callback will be invoked by a zero timeout.
	 */
	public $onUpdate(callback: Action): void {
		this._updateCallbacks.push(callback);
		this._updateCallbackTimeout ||=
			setTimeout(() => this._flushUpdateCallback(), 0);
	}

	/**
	 * Setup a one-time callback immediately after returning from the Core.
	 */
	public $onReturn(callback: Action): void {
		this._returnCallbacks.push(callback);
	}

	/**
	 * Currently there's no way to directly get the full async stack trace,
	 * so in case we need to invoke {@link _callCore} in an async stack,
	 * we have to manually record the stack trace before we enter the async
	 * parts.
	 */
	public $createCoreProxy(stack?: string): Route {
		return new Proxy({}, {
			get: (controllers: Record<string, object>, controller: string) =>
				controllers[controller] ||=
					this._createControllerProxy(controller, stack),
		}) as Route;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private _createControllerProxy(
		controller: string, stack?: string
	): Record<string, Action> {
		return new Proxy({}, {
			get: (actions: Record<string, Action>, action: string) =>
				actions[action] ||= (...args: unknown[]) =>
					this._callCore(controller, action, args, stack),
		});
	}

	/**
	 * Send a request to the Core worker and obtain a direct result or an
	 * {@link UpdateModel}.
	 */
	private async _callCore(
		controller: string, action: string, args: unknown[], stack?: string
	): Promise<unknown> {
		// There could be pending calling after fatal error.
		// In that case we throw an error to stop further processing.
		if(this._fatal) throw new Error();

		// Create one here if the client stack trace is not provided.
		stack ??= new Error().stack || "";

		clearTimeout(this._updateCallbackTimeout);
		const request = { controller, action, value: args } as CoreRequest;
		const callbacks = this._returnCallbacks.concat();
		this._returnCallbacks.length = 0;
		this._pendingCalls++;
		const timed = !UNTIMED_ROUTES.has(controller + "." + action) &&
			this._flapCount <= MAX_TIMED_FLAPS;
		const start = performance.now();
		const response = await callCore(this._worker, request, timed);
		this._pendingCalls--;
		if(response.time !== undefined) {
			this._callRecords.push({
				route: controller + "." + action,
				core: response.time,
				wall: Math.round(performance.now() - start),
			});
			const records = this._callRecords;
			if(records.length > MAX_CALL_RECORDS) records.shift();
		}
		for(const callback of callbacks) callback();
		if("error" in response) {
			await this._handleCoreError(request, response, stack);
		} else if("update" in response) {
			this.$updateCount++;
			this.design.$update(response.update);
			this._flushUpdateCallback();
			// Note that the flushing is also invoked on initialization
			this.history.$flush();
			this.design.$resetPrototype();
		} else {
			// No update is involved, so the pending update callbacks (if any)
			// have to wait for the timeout again (it was cleared above),
			// unless other callings will flush them.
			if(this._updateCallbacks.length && !this._pendingCalls) {
				this._updateCallbackTimeout =
					setTimeout(() => this._flushUpdateCallback(), 0);
			}
			return response.value;
		}
	}

	/**
	 * The number of flaps, including the prototypes not yet sent back from the
	 * Core (in particular, all flaps on initialization).
	 */
	private get _flapCount(): number {
		const layout = this.design.layout;
		return layout.flapCount + this.design.$prototype.layout.flaps.length;
	}

	private async _handleCoreError(
		request: object, response: ErrorResponse, stack: string
	): Promise<never> {
		// Stop hovering effect
		this.design.sheet.$view.interactiveChildren = false;
		if(this._initialized && !this._fatal) {
			this._fatal = true;
			// Display a fatal message and close self, if the project has
			// already been initialized. If not, the error thrown below will be
			// caught by the App.
			const coreError = response.error;
			coreError.clientTrace = stack;
			coreError.request = request;
			coreError.timeout = CORE_TIMEOUT;
			coreError.recentCalls = this._callRecords;
			Project.$onFatalError();
			await options.onError?.(this.id, coreError, this.history.$backup);
		}
		throw new Error(); // Stop all further actions.
	}

	private _flushUpdateCallback(): void {
		for(const callback of this._updateCallbacks) callback();
		this._updateCallbacks.length = 0;
		this._updateCallbackTimeout = undefined;
	}
}

/**
 * If the timeout fires later than expected by this much (in milliseconds), the
 * main thread has been starved too, and the timeout says nothing about the
 * computation itself.
 */
const MAX_TIMER_DELAY = 500;

/** Below this frame rate, the device is way too slow to run the app. */
const MIN_FRAME_RATE = 5;

/**
 * Whether the device is way too slow, so that a timeout says nothing about the
 * computation itself. In that case, the timeout is not worth reporting, and
 * terminating the computation only makes things worse.
 *
 * Checked only as the timeout occurs, so that it costs nothing normally.
 */
function isTooSlow(): boolean {
	if(isSoftwareRendering()) return true;
	const fps = getFrameRate();
	return fps !== undefined && fps < MIN_FRAME_RATE;
}

/** @param timed Whether to fail the request after {@link CORE_TIMEOUT}. */
function callCore(
	worker: Worker, request: CoreRequest, timed: boolean
): Promise<CoreResponse> {
	if(!timed) return callWorker<CoreResponse>(worker, request);
	return new Promise(resolve => {
		// Setup a timeout mechanism.
		const delays: number[] = [];
		let timeout: ReturnType<typeof setTimeout>;
		const arm = (): void => {
			const start = performance.now();
			timeout = setTimeout(() => {
				const delay = performance.now() - start - CORE_TIMEOUT;
				delays.push(Math.round(delay));

				// The device is overloaded or the page has been suspended (for
				// example, when switched to the background on iOS), during
				// which the computation is slowed down or paused as well, so
				// we give it another round.
				if(delay > MAX_TIMER_DELAY) return arm();

				// Let the computation go on. The user will find out that the
				// device is unable to run the app.
				if(isTooSlow()) return;

				/// #if DEBUG
				// We don't kill the worker in debug mode to allow debugging
				// the issue.
				console.error("Core computation timeout.");
				/// #else
				worker.terminate(); // Terminate immediately in this case
				resolve({
					error: {
						message: "Computation timeout",
						coreTrace: "",
						timerDelays: delays,
					} as CoreError,
				});
				/// #endif
			}, CORE_TIMEOUT);
		};
		arm();
		callWorker<CoreResponse>(worker, request).then(response => {
			clearTimeout(timeout);
			resolve(response);
		});
	});
}
