import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

/** Requests of Google Analytics, which tests shouldn't depend on or pollute. */
const ANALYTICS = /^https:\/\/(www\.)?(googletagmanager|google-analytics)\.com\//;

/**
 * The {@link base test} with the analytics requests blocked in every context.
 *
 * Tests that check the analytics can still inspect `dataLayer`,
 * where gtag.js queues the commands regardless of the network.
 */
export const test = base.extend({
	context: async ({ context }, use) => {
		await context.route(ANALYTICS, route => route.abort("blockedbyclient"));
		await use(context);
	},
});
