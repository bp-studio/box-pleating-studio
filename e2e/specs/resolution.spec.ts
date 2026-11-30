import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";

import type { Page } from "@playwright/test";

/**
 * Counts the distinct colors in a screenshot of the workspace,
 * which is 1 if nothing is rendered.
 */
async function countColors(page: Page): Promise<number> {
	const workspace = page.locator("#divWorkspace canvas");
	const png = (await workspace.screenshot()).toString("base64");
	return await page.evaluate(async data => {
		const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
		const bitmap = await createImageBitmap(blob);
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const context = canvas.getContext("2d")!;
		context.drawImage(bitmap, 0, 0);
		const pixels = new Uint32Array(
			context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer
		);
		return new Set(pixels).size;
	}, png);
}

test.describe("Zoomed out on a low-density display", () => {
	// devicePixelRatio < 1 used to give the renderer a zero resolution,
	// which broke the rendering entirely (and crashed WebGPU).
	test.use({ deviceScaleFactor: 0.9 });

	test("Renders the project", async ({ page }) => {
		const errors: string[] = [];
		page.on("pageerror", e => errors.push(e.message));

		await page.goto("/");
		const studio = new StudioPage(page);
		await studio.initialized();
		await studio.newProject();
		await studio.update();

		// Wait for a few frames to be rendered.
		await page.evaluate(() => new Promise(resolve => {
			requestAnimationFrame(() => requestAnimationFrame(resolve));
		}));

		// The grid, the tree and the labels are drawn.
		expect(await countColors(page)).toBeGreaterThan(2);
		expect(errors).toEqual([]);
	});
});
