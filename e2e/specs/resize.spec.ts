import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";
import { NewTree } from "../sample/sample";

import type { Page } from "@playwright/test";

/** Open the sample in layout view and select flap 2 at (8,6) of radius 2. */
async function selectFlap(page: Page): Promise<StudioPage> {
	await page.goto(NewTree);
	const studio = new StudioPage(page);
	await expect(page.getByText("Tree structure view")).toBeInViewport();
	await page.keyboard.press("2"); // Switch to layout view
	await expect(page.getByRole("contentinfo")).toContainText("Flaps: 3");
	await studio.mouse.click(8, 6);
	expect(await studio.getTag()).toBe("f2");
	return studio;
}

test("Shows the handles only for a single selected flap", async ({ page }) => {
	const studio = await selectFlap(page);
	expect(await studio.getResizeHandles()).toHaveLength(8);

	await studio.selectAll();
	expect(await studio.getSelectionCount()).toBe(3);
	await studio.nextTick();
	expect(await studio.getResizeHandles()).toHaveLength(0);
});

test("Hides the handles during drag-selection", async ({ page }) => {
	const studio = await selectFlap(page);

	// Start outside the sheet, and select flap 2 only
	await studio.mouse.move(-1, 9);
	await page.mouse.down();
	await studio.mouse.move(9, 5, { steps: 5 });
	await studio.nextTick();
	expect(await studio.getTag()).toBe("f2");
	expect(await studio.getResizeHandles()).toHaveLength(0);

	await page.mouse.up();
	await studio.nextTick();
	expect(await studio.getResizeHandles()).toHaveLength(8);
});

test("Shows the handles of a flap as large as the sheet", async ({ page }) => {
	const studio = await selectFlap(page);
	const sheet = (await studio.getSheet("layout"))!;
	const size = Math.min(sheet.width, sheet.height);

	// Move the flap to the corner, and enlarge it to the size of the sheet.
	await studio.mouse.move(8, 6);
	await page.mouse.down();
	await studio.mouse.move(0, 0, { steps: 5 });
	await page.mouse.up();
	await studio.update();
	expect(await studio.getSelectedFlap()).toMatchObject({ x: 0, y: 0 });
	await studio.dragResizeHandle({ x: 1, y: 1 }, { x: size - 2, y: size - 2 });
	expect(await studio.getRadius()).toBe(size);

	// The handles of the quadrant inside the sheet are shown, even though they
	// lie outside.
	const handles = (await studio.getResizeHandles()).map(h => h.handle);
	expect(handles).toEqual(expect.arrayContaining([
		{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
	]));
});

test("Resizes the width and the height", async ({ page }) => {
	const studio = await selectFlap(page);

	await studio.dragResizeHandle({ x: 1, y: 0 }, { x: 2, y: 0 });
	expect(await studio.getSelectedFlap())
		.toMatchObject({ x: 8, y: 6, width: 2, height: 0 });

	// The opposite side stays
	await studio.dragResizeHandle({ x: -1, y: 0 }, { x: -1, y: 0 });
	expect(await studio.getSelectedFlap())
		.toMatchObject({ x: 7, y: 6, width: 3, height: 0 });

	await studio.dragResizeHandle({ x: 0, y: 1 }, { x: 0, y: 1 });
	expect(await studio.getSelectedFlap())
		.toMatchObject({ x: 7, y: 6, width: 3, height: 1 });

	// Each dragging is one step
	await page.keyboard.press("Control+z");
	await studio.update();
	expect(await studio.getSelectedFlap())
		.toMatchObject({ x: 7, y: 6, width: 3, height: 0 });
	await page.keyboard.press("Control+z");
	await studio.update();
	expect(await studio.getSelectedFlap())
		.toMatchObject({ x: 8, y: 6, width: 2, height: 0 });
});

test("Resizes the radius", async ({ page }) => {
	const studio = await selectFlap(page);

	// The corner follows the pointer, and the location stays
	await studio.dragResizeHandle({ x: 1, y: 1 }, { x: 1, y: 1 });
	expect(await studio.getSelectedFlap()).toMatchObject({ x: 8, y: 6 });
	expect(await studio.getRadius()).toBe(3);

	await studio.dragResizeHandle({ x: -1, y: -1 }, { x: 1, y: 1 });
	expect(await studio.getSelectedFlap()).toMatchObject({ x: 8, y: 6 });
	expect(await studio.getRadius()).toBe(2);

	await page.keyboard.press("Control+z");
	await studio.update();
	expect(await studio.getRadius()).toBe(3);
});

test("Shows the dimensions in the status bar", async ({ page }) => {
	const studio = await selectFlap(page);
	const status = page.getByRole("contentinfo");
	const handles = await studio.getResizeHandles();
	const ne = handles.find(h => h.handle.x == 1 && h.handle.y == 1)!;
	const { x, y } = ne.center;

	await studio.mouse.move(x, y);
	await page.mouse.down();
	await studio.mouse.move(x + 1, y + 1, { steps: 5 });
	await expect(status).toContainText("Radius: 3, Width: 0, Height: 0");

	await page.mouse.up();
	await expect(status).not.toContainText("Radius");
});

test("Stays within the sheet", async ({ page }) => {
	const studio = await selectFlap(page);
	const { width } = (await studio.getSheet("layout"))!;

	// Beyond the right side of the sheet, but still inside the viewport,
	// otherwise some browsers don't dispatch the events.
	await studio.dragResizeHandle({ x: 1, y: 0 }, { x: width - 8 + 2, y: 0 });
	const flap = await studio.getSelectedFlap();
	expect(flap.x).toBe(8);
	expect(flap.x + flap.width).toBe(width);
});
