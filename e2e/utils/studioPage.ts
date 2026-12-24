import { expect } from "@playwright/test";

import type { JFlap, JSheet } from "shared/json/components";
import type { DesignMode } from "shared/json";
import type { Draggable } from "client/base/draggable";
import type { JSHandle, Mouse, Page } from "@playwright/test";
import type * as Studio from "client/main";
import type { Flap } from "client/project/components/layout/flap";

type BPStudio = typeof Studio;

type ResizeHandle = ReturnType<BPStudio["getHandles"]>[number];

export class StudioPage {

	/** A {@link Proxy} of {@link Mouse} that translates grid coordinates. */
	public readonly mouse: Mouse;

	constructor(public readonly page: Page) {
		this.mouse = new Proxy(this.page.mouse, {
			get: (target, p, receiver) => {
				if(p == "click" || p == "move") {
					return async (...args: Parameters<Mouse[typeof p]>):
					Promise<void> => {
						const bpHandle = await this.getHandle();
						const pt = await this.page.evaluate(
							([bp, x, y]) => bp.resolveCoordinate({ x, y }),
							[bpHandle, args[0], args[1]] as const
						);
						// eslint-disable-next-line require-atomic-updates
						args[0] = pt.x; args[1] = pt.y;
						await Reflect.apply(target[p], receiver, args);
					};
				}
				return Reflect.get(target, p, receiver);
			},
		});
	}

	/** Await for BP Studio initialization. */
	public async initialized(): Promise<void> {
		const menu = this.page.getByRole("menubar");
		await expect(menu).toBeInViewport();
		await expect(menu.getByRole("menuitem").first()).toBeEnabled();
	}

	/** Create a new project and wait for the workspace to be ready. */
	public async newProject(): Promise<void> {
		await this.page.getByRole("menuitem", { name: "File" }).click();
		await this.page.getByRole("menuitem", { name: /New project$/ }).click();
		await expect(this.page.getByRole("tab")).toBeAttached({ timeout: 10000 });
		await expect(this.page.getByText("Tree structure view")).toBeInViewport();
	}

	public async layoutReady(): Promise<void> {
		await expect(this.page.getByRole("tab")).toBeAttached({ timeout: 10000 });
		await expect(this.page.getByText("Layout view")).toBeInViewport();
	}

	/** Wait for the core to complete updating */
	public async update(): Promise<void> {
		const bpHandle = await this.getHandle();
		await this.page.evaluate(bp => bp.waitForUpdate(), bpHandle);
	}

	/**
	 * Get the x-coordinate of the location of the selected
	 * {@link Draggable}.
	 */
	public async getX(): Promise<number> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getX(), bpHandle);
	}

	public async getCanUndo(): Promise<boolean> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.history.canUndo, bpHandle);
	}

	public async getCanRedo(): Promise<boolean> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.history.canRedo, bpHandle);
	}

	public async nextTick(): Promise<void> {
		const bpHandle = await this.getHandle();
		await this.page.evaluate(bp => bp.nextTick(), bpHandle);
	}

	public async getTag(): Promise<string | undefined> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getSelectionTag(), bpHandle);
	}

	public async getVertices(): Promise<Record<number, IPoint>> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getVertices(), bpHandle);
	}

	public async getFlap(id: number) {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(
			([bp, i]) => bp.getFlap(i),
			[bpHandle, id] as const
		);
	}

	public async getSelectedFlap(): Promise<JFlap> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(
			bp => (bp.selection.selections[0] as Flap).toJSON(),
			bpHandle
		);
	}

	/** The radius of the selected flap. */
	public async getRadius(): Promise<number> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getRadius(), bpHandle);
	}

	public async getSheet(mode: DesignMode): Promise<JSheet | undefined> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(
			([bp, m]) => bp.getSheet(m),
			[bpHandle, mode] as const
		);
	}

	public async getSelectionCount(): Promise<number> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(
			bp => bp.selection.selections.length, bpHandle
		);
	}

	/**
	 * Select all objects in the current view. Unlike pressing Ctrl+A, this
	 * doesn't depend on the keyboard focus.
	 */
	public async selectAll(): Promise<void> {
		const bpHandle = await this.getHandle();
		await this.page.evaluate(bp => bp.selection.selectAll(), bpHandle);
	}

	/** The visible resize handles of the flaps, in grid coordinates. */
	public async getResizeHandles(): Promise<ResizeHandle[]> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getHandles(), bpHandle);
	}

	/** Tap at the given grid coordinates. */
	public async tap(x: number, y: number): Promise<void> {
		const pt = await this.getPosition(x, y);
		await this.page.touchscreen.tap(pt.x, pt.y);
	}

	/** Tap on the resize handle of the given direction. */
	public async tapResizeHandle(dir: IPoint): Promise<void> {
		const { x, y } = await this.getResizeHandleCenter(dir);
		await this.tap(x, y);
	}

	/** The direction of the focused resize handle, if any. */
	public async getFocusedHandle(): Promise<IPoint | null> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getFocusedHandle(), bpHandle);
	}

	/** Drag the resize handle of the given direction by the given vector. */
	public async dragResizeHandle(dir: IPoint, v: IPoint): Promise<void> {
		await this.holdHandle(await this.getResizeHandleCenter(dir), v);
		await this.page.mouse.up();
		await this.update();
	}

	/** The visible resize handles of the active sheet, in grid coordinates. */
	public async getSheetHandles(): Promise<ResizeHandle[]> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getSheetHandles(), bpHandle);
	}

	/** Tap on the handle of the sheet in the given direction. */
	public async tapSheetHandle(dir: IPoint): Promise<void> {
		// They are not available until the camera stops
		await expect.poll(async () => (await this.getSheetHandles()).length)
			.toBeGreaterThan(0);
		const { x, y } = findHandle(await this.getSheetHandles(), dir);
		await this.tap(x, y);
	}

	/** The scale of the active sheet, in pixels per grid unit. */
	public async getScale(): Promise<number> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(bp => bp.getScale(), bpHandle);
	}

	/** The position of the given grid coordinates on the page. */
	public async getPosition(x: number, y: number): Promise<IPoint> {
		const bpHandle = await this.getHandle();
		return await this.page.evaluate(
			([bp, px, py]) => bp.resolveCoordinate({ x: px, y: py }),
			[bpHandle, x, y] as const
		);
	}

	/**
	 * Drag the handle of the sheet in the given direction by the given vector,
	 * without releasing it.
	 */
	public async holdSheetHandle(dir: IPoint, v: IPoint): Promise<void> {
		const handles = await this.getSheetHandles();
		await this.holdHandle(findHandle(handles, dir), v);
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private async getResizeHandleCenter(dir: IPoint): Promise<IPoint> {
		return findHandle(await this.getResizeHandles(), dir);
	}

	private async holdHandle({ x, y }: IPoint, v: IPoint): Promise<void> {
		await this.mouse.move(x, y);
		await this.page.mouse.down();
		await this.mouse.move(x + v.x, y + v.y, { steps: 5 });
	}

	private _handle: JSHandle<BPStudio> | undefined;

	private async getHandle(): Promise<JSHandle<BPStudio>> {
		return this._handle ??= await this.page.evaluateHandle<typeof Studio>("bp");
	}
}

/** The center of the handle in the given direction. */
function findHandle(handles: ResizeHandle[], dir: IPoint): IPoint {
	const target =
		handles.find(h => h.handle.x == dir.x && h.handle.y == dir.y);
	expect(target).toBeDefined();
	return target!.center;
}
