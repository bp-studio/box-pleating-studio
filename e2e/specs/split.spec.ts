import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";
import { GuanYu } from "../sample/sample";

import type { JSHandle, Page } from "@playwright/test";
import type * as Studio from "client/main";
import type { DesignMode } from "shared/json";

type BPStudio = typeof Studio;

/** The selected tags, and the tags of all controls drawn as selected. */
interface SelectionState {
	selected: string[];
	appears: string[];
}

/** Helpers for operating on the split view. */
class SplitPage {

	private _bp!: JSHandle<BPStudio>;

	constructor(public readonly page: Page) { }

	/** Open the sample project in the split view. */
	public async open(): Promise<void> {
		await this.page.goto(GuanYu);
		await new StudioPage(this.page).layoutReady();
		this._bp = await this.page.evaluateHandle<BPStudio>("bp");
		// The accessible name of the button is its icon, so we use the title
		await this.page.locator("button[title^='Side by side']").click();
		await this.nextTick();
	}

	public nextTick(): Promise<void> {
		return this.page.evaluate(bp => bp.nextTick(), this._bp);
	}

	/** Wait for the Core to complete updating. */
	public update(): Promise<void> {
		return this.page.evaluate(bp => {
			const design = bp.projects.current.value!.design;
			return design.$batchUpdateManager.$updateComplete;
		}, this._bp);
	}

	/** The page coordinates of a point on the sheet of the given mode. */
	public toPage(mode: DesignMode, p: IPoint): Promise<IPoint> {
		return this.page.evaluate(
			([bp, m, pt]) => bp.resolveCoordinate(pt, m),
			[this._bp, mode, p] as const
		);
	}

	/** The page coordinates of a point given relative to a pane. */
	public inPane(mode: DesignMode, fx: number, fy: number): Promise<IPoint> {
		return this.page.evaluate(([bp, m, x, y]) => {
			const pane = bp.projects.current.value!.design[m].$sheet.$pane;
			const rect = document.querySelector("#divWorkspace canvas")!
				.getBoundingClientRect();
			return {
				x: rect.left + pane.x + pane.width * x,
				y: rect.top + pane.y + pane.height * y,
			};
		}, [this._bp, mode, fx, fy] as const);
	}

	/** Drag-select in the upper part of the pane, optionally not releasing. */
	public async boxSelect(mode: DesignMode, release = true): Promise<void> {
		const from = await this.inPane(mode, 0.03, 0.03);
		const to = await this.inPane(mode, 0.97, 0.45);
		await this.page.mouse.move(from.x, from.y);
		await this.page.mouse.down();
		await this.page.mouse.move(to.x, to.y, { steps: 8 });
		if(release) await this.page.mouse.up();
		await this.nextTick();
	}

	public async click(mode: DesignMode, p: IPoint): Promise<void> {
		const pt = await this.toPage(mode, p);
		await this.page.mouse.click(pt.x, pt.y);
		await this.nextTick();
	}

	/** Drag from a point on the sheet of the given mode by grid units. */
	public async drag(
		mode: DesignMode, p: IPoint, dx: number, dy: number
	): Promise<void> {
		const from = await this.toPage(mode, p);
		const to = await this.toPage(mode, { x: p.x + dx, y: p.y + dy });
		await this.page.mouse.move(from.x, from.y);
		await this.page.mouse.down();
		await this.page.mouse.move(to.x, to.y, { steps: 8 });
		await this.page.mouse.up();
		await this.update();
	}

	public state(): Promise<SelectionState> {
		return this.page.evaluate(bp => {
			const design = bp.projects.current.value!.design;
			const controls = [
				...design.tree.$sheet.$controls,
				...design.layout.$sheet.$controls,
			];
			return {
				selected: bp.selection.selections.map(c => c.$tag).sort(),
				appears: controls
					.filter(c => c.$appearsSelected).map(c => c.$tag).sort(),
			};
		}, this._bp);
	}

	/** Set the zoom of the sheet of the given mode. */
	public async zoom(mode: DesignMode, zoom: number): Promise<void> {
		await this.page.evaluate(([bp, m, z]) => {
			bp.projects.current.value!.design[m].$sheet.zoom = z;
		}, [this._bp, mode, zoom] as const);
		await this.nextTick();
	}

	/** The page coordinates of the objects of the given tags. */
	public async pagePositions(
		mode: DesignMode, tags: string[]
	): Promise<IPoint[]> {
		const locations = await this.locations(tags);
		return Promise.all(locations.map(p => this.toPage(mode, p)));
	}

	/** The tags of the flaps of the leaves among the given vertices. */
	public leafFlaps(vertices: string[]): Promise<string[]> {
		return this.page.evaluate(([bp, ts]) => {
			const design = bp.projects.current.value!.design;
			type Vertex = { isLeaf: boolean };
			return ts
				.filter(t => (design.$query(t) as unknown as Vertex).isLeaf)
				.map(t => "f" + t.slice(1)).sort();
		}, [this._bp, vertices] as const);
	}

	/** The locations of the flaps or vertices of the given tags. */
	public locations(tags: string[]): Promise<IPoint[]> {
		return this.page.evaluate(([bp, ts]) => {
			const design = bp.projects.current.value!.design;
			return ts.map(t => {
				type Located = { $location: IPoint };
				const obj = design.$query(t) as unknown as Located;
				return { ...obj.$location };
			});
		}, [this._bp, tags] as const);
	}
}

/** The tags among the given ones that start with the given prefix. */
function ofType(tags: string[], prefix: "f" | "v"): string[] {
	return tags.filter(t => new RegExp(`^${prefix}\\d+$`).test(t));
}

let split: SplitPage;

test.beforeEach(async ({ page }) => {
	split = new SplitPage(page);
	await split.open();
});

test("Mirrors the selection in the other pane", async () => {
	// A leaf vertex and its flap
	const [vertex] = await split.locations(["v41"]);
	await split.click("tree", vertex);
	expect(await split.state()).toEqual({
		selected: ["v41"],
		appears: ["f41", "v41"],
	});

	// An edge and its river
	const [v16, v20] = await split.locations(["v16", "v20"]);
	await split.click("tree", { x: (v16.x + v20.x) / 2, y: (v16.y + v20.y) / 2 });
	expect(await split.state()).toEqual({
		selected: ["e16,20"],
		appears: ["e16,20", "r16,20"],
	});

	// The other way around
	const [flap] = await split.locations(["f41"]);
	await split.click("layout", flap);
	expect(await split.state()).toEqual({
		selected: ["f41"],
		appears: ["f41", "v41"],
	});
});

test("Mirrors the selection during drag-selection", async ({ page }) => {
	await split.boxSelect("tree", false);
	const { selected, appears } = await split.state();
	const flaps = ofType(appears, "f");
	expect(flaps.length).toBeGreaterThan(1);
	// Exactly the flaps of the selected leaves
	expect(flaps).toEqual(await split.leafFlaps(ofType(selected, "v")));
	await page.mouse.up();
});

test("Drags the mirrored selection in the other pane", async () => {
	await split.boxSelect("tree");
	const flaps = ofType((await split.state()).appears, "f");
	expect(flaps.length).toBeGreaterThan(1);

	const before = await split.locations(flaps);
	await split.drag("layout", before[0], 0, -1);
	const after = await split.locations(flaps);
	// All of them move by the same displacement
	const moves = after.map((p, i) => ({
		x: p.x - before[i].x,
		y: p.y - before[i].y,
	}));
	expect(moves[0]).not.toEqual({ x: 0, y: 0 });
	for(const move of moves) expect(move).toEqual(moves[0]);
	// The selection is carried over to the layout
	expect((await split.state()).selected).toEqual(flaps.slice().sort());
});

test("Clears the mirrored selection by clicking elsewhere", async () => {
	await split.boxSelect("tree");
	const corner = await split.inPane("layout", 0.005, 0.005);
	await split.page.mouse.click(corner.x, corner.y);
	await split.nextTick();
	expect(await split.state()).toEqual({ selected: [], appears: [] });
});

test("Draws drag-selection only in its pane", async ({ page }) => {
	// Zoom in the tree, so that some vertices go beyond the pane
	await split.zoom("tree", 300);

	// A pixel in the margin of the layout pane, where nothing is drawn
	const probe = await split.inPane("layout", 0.5, 0.985);
	const clip = { x: probe.x, y: probe.y, width: 1, height: 1 };
	const pixel = await page.screenshot({ clip });

	// Drag from the tree pane all the way into the layout pane
	const from = await split.inPane("tree", 0.03, 0.03);
	const to = await split.inPane("layout", 0.97, 0.995);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y, { steps: 8 });
	await split.nextTick();
	expect(await page.screenshot({ clip })).toEqual(pixel);
	await page.mouse.up();
	await split.nextTick();

	// The vertices beyond the pane are still selected,
	// as if the rectangle continues behind the other pane.
	const { selected } = await split.state();
	const { x: right } = await split.inPane("tree", 1, 0);
	const vertices = await split.pagePositions("tree", ofType(selected, "v"));
	expect(vertices.some(p => p.x > right)).toBe(true);
});
