import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";

import type { BrowserContext, Page } from "@playwright/test";

/** Creating the shared memory of the multi-threaded build. */
const SHARED_MEMORY = /new WebAssembly\.Memory\(\{[^}]*shared:!0\}\)/;

/** The reference to the wasm file of a build. */
const WASM_FILE = /[0-9a-f]+\.module\.wasm/g;

/**
 * Make the builds of the optimizer fail to initialize, by patching the chunks
 * as they are loaded. Returns the number of chunks patched so far.
 * @param both Whether to make the single-threaded build fail as well.
 */
async function breakOptimizer(
	context: BrowserContext, both: boolean
): Promise<() => number> {
	let patched = 0;
	await context.route(/\/static\/js\/async\/[^/]+\.js$/, async route => {
		const response = await route.fetch();
		let body = await response.text();
		if(SHARED_MEMORY.test(body)) {
			// As in Safari 16, which fails to reserve the shared memory
			body = body.replace(SHARED_MEMORY, "(()=>{throw new RangeError(\"Out of memory\")})()");
			patched++;
		} else if(both && body.includes("Asyncify") && WASM_FILE.test(body)) {
			body = body.replace(WASM_FILE, "missing.module.wasm");
			patched++;
		}
		await route.fulfill({ response, body });
	});
	return () => patched;
}

/** Whether the given event has been reported to GA with the given text. */
function isReported(page: Page, name: string, text: string): Promise<boolean> {
	return page.evaluate(([n, t]) =>
		(window as unknown as { dataLayer: IArguments[] }).dataLayer.some(
			args => args[0] == "event" && args[1] == n &&
				Object.values(args[2] as object).join("").includes(t)
		), [name, text] as const);
}

async function openOptimizer(page: Page): Promise<void> {
	await page.getByRole("menuitem", { name: "Tools" }).click();
	await page.getByRole("menuitem", { name: "Optimize layout", exact: true }).click();
}

test.describe("Optimizer", () => {

	// The optimizer is not loaded in WebKit, see client/plugins/optimizer.
	// eslint-disable-next-line playwright/no-skipped-test -- as above
	test.skip(({ browserName }) => browserName == "webkit");

	test("Falls back to the single-threaded build", async ({ page, context }) => {
		const patched = await breakOptimizer(context, false);
		await page.goto("/");
		const studio = new StudioPage(page);
		await studio.initialized();
		await expect.poll(patched).toBe(1);
		await expect.poll(() => isReported(page, "optimizer_load_error", "Out of memory")).toBe(true);

		await studio.newProject();
		await openOptimizer(page);
		const dialog = page.locator(".modal.show");
		await expect(dialog.getByText("Multiple-processing activated")).toBeHidden();
		await dialog.getByRole("button", { name: "Run!" }).click();
		await expect(dialog).toBeHidden({ timeout: 30000 });
	});

	test("Does not prevent the app from starting", async ({ page, context }) => {
		const patched = await breakOptimizer(context, true);
		await page.goto("/");
		const studio = new StudioPage(page);
		await studio.initialized();
		await expect.poll(patched).toBe(2);
		await expect(page.locator("#requirement")).toBeHidden();

		await studio.newProject();
		await openOptimizer(page);
		const dialog = page.locator(".modal.show");
		await dialog.getByRole("button", { name: "Run!" }).click();
		await expect(dialog).toContainText("does not support");
	});

});
