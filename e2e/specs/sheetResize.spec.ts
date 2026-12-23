import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";
import { NewTree } from "../sample/sample";

import type { Page } from "@playwright/test";

/** Open the sample in layout view, with flaps 2 at (8,6) and 3 at (12,10). */
async function openLayout(page: Page): Promise<StudioPage> {
	await page.goto(NewTree);
	const studio = new StudioPage(page);
	await expect(page.getByText("Tree structure view")).toBeInViewport();
	await page.keyboard.press("2"); // Switch to layout view
	await expect(page.getByRole("contentinfo")).toContainText("Flaps: 3");
	return studio;
}

test("Shows the handles only when nothing is selected", async ({ page }) => {
	const studio = await openLayout(page);
	expect(await studio.getSheetHandles()).toHaveLength(8);
	await studio.mouse.click(8, 6);
	await studio.nextTick();
	expect(await studio.getSheetHandles()).toHaveLength(0);
});

test("Resizes the sheet from the lower-left corner", async ({ page }) => {
	const studio = await openLayout(page);
	const status = page.getByRole("contentinfo");
	const { width, height } = (await studio.getSheet("layout"))!;
	const scale = await studio.getScale();
	const before = await studio.getPosition(8, 6);

	// Everything stays the same during the dragging. Both dimensions change by
	// the same amount, even if the pointer is not exactly on the diagonal.
	await studio.holdSheetHandle({ x: -1, y: -1 }, { x: -3, y: -1 });
	await expect(status)
		.toContainText(`Width: ${width + 2}, Height: ${height + 2}`);
	expect(await studio.getScale()).toBe(scale);
	expect(await studio.getPosition(8, 6)).toEqual(before);
	expect(await studio.getSheet("layout")).toMatchObject({ width, height });

	// The flaps stay at the same place relative to the opposite corner
	await page.mouse.up();
	await expect.poll(() => studio.getSheet("layout"))
		.toMatchObject({ width: width + 2, height: height + 2 });
	await studio.update();
	expect(await studio.getFlap(2)).toMatchObject({ x: 10, y: 8 });
	expect(await studio.getFlap(3)).toMatchObject({ x: 14, y: 12 });
	await expect(status).not.toContainText("Width");

	// The camera moves to fit the new size
	await expect.poll(() => studio.getScale()).not.toBeCloseTo(scale);

	// It is one step in the history
	await page.keyboard.press("Control+z");
	await expect.poll(() => studio.getSheet("layout"))
		.toMatchObject({ width, height });
	expect(await studio.getFlap(2)).toMatchObject({ x: 8, y: 6 });
	expect(await studio.getCanUndo()).toBe(false);
	await expect.poll(() => studio.getScale()).toBeCloseTo(scale);
});

test("Resizes the sheet in the tree view", async ({ page }) => {
	await page.goto(NewTree);
	const studio = new StudioPage(page);
	await expect(page.getByText("Tree structure view")).toBeInViewport();
	await expect.poll(async () => (await studio.getSheetHandles()).length)
		.toBe(8);
	const { width, height } = (await studio.getSheet("tree"))!;
	const vertices = await studio.getVertices();

	// The coordinates don't change on dragging the right side
	await studio.holdSheetHandle({ x: 1, y: 0 }, { x: -1, y: 3 });
	await page.mouse.up();
	await expect.poll(() => studio.getSheet("tree"))
		.toMatchObject({ width: width - 1, height });
	expect(await studio.getVertices()).toEqual(vertices);
	await expect.poll(() => studio.getCanUndo()).toBe(true);
	await page.keyboard.press("Control+z");
	await expect.poll(() => studio.getSheet("tree"))
		.toMatchObject({ width, height });

	// On dragging the left side they do, together with the flaps in sync, and
	// all of them are in one step.
	await expect.poll(async () => (await studio.getSheetHandles()).length)
		.toBe(8);
	await studio.holdSheetHandle({ x: -1, y: 0 }, { x: -2, y: 0 });
	await page.mouse.up();
	await expect.poll(() => studio.getSheet("tree"))
		.toMatchObject({ width: width + 2, height });
	await studio.update();
	const moved = await studio.getVertices();
	expect(moved[2]).toEqual({ x: vertices[2].x + 2, y: vertices[2].y });
	await page.keyboard.press("Control+z");
	await expect.poll(() => studio.getVertices()).toEqual(vertices);
	expect(await studio.getCanUndo()).toBe(false);
});

test("Resizes a diagonal sheet about its center", async ({ page }) => {
	const studio = await openLayout(page);
	await page.getByRole("combobox").selectOption({ label: "Diagonal grid" });
	await expect.poll(async () => (await studio.getSheetHandles()).length)
		.toBe(4);
	const { width: size } = (await studio.getSheet("layout"))!;
	const { x, y } = (await studio.getFlap(2))!;

	await studio.holdSheetHandle({ x: 0, y: 1 }, { x: 0, y: 1 });
	await expect(page.getByRole("contentinfo"))
		.toContainText(`Size: ${size + 2}`);
	await page.mouse.up();
	await expect.poll(() => studio.getSheet("layout"))
		.toMatchObject({ width: size + 2 });
	await studio.update();
	expect(await studio.getFlap(2)).toMatchObject({ x: x + 1, y: y + 1 });
});
