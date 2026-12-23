import { expect, test } from "../utils/test";
import { MockFileSystemFileHandle } from "../utils/mockFileSystemFileHandle";
import { StudioPage } from "../utils/studioPage";
import { NewTree } from "../sample/sample";

/** 360 x 640 Resolution, Chrome */
test.describe("Galaxy S5", () => {

	test("Shows 5 recent files", async ({ page }) => {
		await page.goto("/");

		// Setup mock file list
		const mockFiles = Array.from({ length: 10 }, (_, i) => new MockFileSystemFileHandle(`project-${i}.bps`));
		await page.waitForFunction(() => typeof window.idbKeyval !== "undefined");
		await page.evaluate(async handles => {
			await window.idbKeyval.set("recent", handles);
		}, mockFiles);
		await page.reload();

		// Await for the items to be visible (in the CSS sense)
		const quickItems = page.locator(".recent .quick-item:visible");
		await expect(quickItems).toHaveCount(10);

		// Assert that only 5 recent files are not clipped by overflow
		// (the number depends on the height of the intro text above)
		const itemsInViewport = await quickItems.evaluateAll(items =>
			items.filter(item => {
				const rect = item.getBoundingClientRect();
				const parentRect = item.parentElement!.getBoundingClientRect();
				return rect.right <= parentRect.right && rect.left >= parentRect.left;
			})
		);
		expect(itemsInViewport).toHaveLength(5);
	});

	test("Resizes a flap with the D-pad", async ({ page }) => {
		await page.goto(NewTree);
		const studio = new StudioPage(page);
		const status = page.getByRole("contentinfo");
		await expect(status).toContainText("Vertices: 5");
		await page.keyboard.press("2"); // Switch to layout view
		await expect(status).toContainText("Flaps: 3");

		// Select flap 2 at (8,6) of radius 2
		await studio.tap(8, 6);
		await expect.poll(() => studio.getTag()).toBe("f2");
		await expect.poll(async () => (await studio.getResizeHandles()).length)
			.toBe(8);

		// Tapping a handle gives it the focus.
		await studio.tapResizeHandle({ x: 1, y: 1 });
		expect(await studio.getFocusedHandle()).toEqual({ x: 1, y: 1 });
		await expect(status).toContainText("Radius: 2, Width: 0, Height: 0");

		// For the diagonal handles, all directions move along the diagonal.
		const dpad = page.locator("#divDPad > div");
		const [up, left, right, down] = [0, 1, 2, 3].map(i => dpad.nth(i));
		await right.tap();
		await expect(status).toContainText("Radius: 3, Width: 0, Height: 0");
		await up.tap();
		await expect(status).toContainText("Radius: 4, Width: 0, Height: 0");
		await down.tap();
		await expect(status).toContainText("Radius: 3, Width: 0, Height: 0");
		expect(await studio.getSelectedFlap()).toMatchObject({ x: 8, y: 6 });

		// The focus moves to another handle.
		await studio.update();
		await studio.tapResizeHandle({ x: -1, y: 0 });
		expect(await studio.getFocusedHandle()).toEqual({ x: -1, y: 0 });
		await left.tap();
		await expect(status).toContainText("Radius: 3, Width: 1, Height: 0");
		expect(await studio.getSelectedFlap()).toMatchObject({ x: 7, y: 6 });

		// Tapping elsewhere removes the focus.
		await studio.tap(8, 6);
		await expect.poll(() => studio.getFocusedHandle()).toBeNull();
		await expect(status).not.toContainText("Radius");
	});

});
