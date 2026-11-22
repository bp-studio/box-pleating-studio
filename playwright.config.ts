import { defineConfig, devices } from "@playwright/test";

import type { LaunchOptions } from "@playwright/test";

/**
 * By default, headless Chromium renders with SwiftShader (software rendering
 * on the CPU) and has no WebGPU adapter, so the tests would only cover the
 * WebGL fallback, and slowly. These flags make it use the real (discrete) GPU
 * on Windows, for both WebGL and WebGPU.
 */
const chromiumLaunchOptions: LaunchOptions = process.platform == "win32" ? {
	args: [
		// WebGL through ANGLE on Direct3D 11 instead of SwiftShader
		"--use-angle=d3d11",
		// Prefer the discrete GPU on machines with two
		"--force_high_performance_gpu",
		// The headless shell doesn't ship dxcompiler.dll, without which
		// WebGPU fails to create a device. This makes Dawn use FXC instead.
		"--disable-dawn-features=use_dxc",
	],
} : {};

/**
 * On Windows, Firefox runs WebGL through ANGLE on Direct3D 11, where linking
 * the shaders of Pixi gets slower and slower as more pages are opened in the
 * same browser (up to several seconds per page, blocking the main thread),
 * making the tests time out randomly. The native OpenGL driver caches the
 * shaders instead.
 */
const firefoxLaunchOptions: LaunchOptions = {
	firefoxUserPrefs: { "webgl.disable-angle": true },
};

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
	testDir: "./e2e",
	/* Run tests in files in parallel */
	fullyParallel: true,
	/* Fail the build on CI if you accidentally left test.only in the source code. */
	forbidOnly: Boolean(process.env.CI),
	/* Retry once on failure */
	retries: 1,
	/* Opt out of parallel tests on CI. */
	workers: process.env.CI ? 1 : undefined,
	/* Reporter to use. See https://playwright.dev/docs/test-reporters */
	reporter: "list",
	/* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
	use: {
		/* Base URL to use in actions like `await page.goto('/')`. */
		/*
		 * Use the IPv4 address explicitly. With "localhost", Firefox tries
		 * IPv4 first and waits for about 2 seconds before falling back to IPv6,
		 * which the preview server listens on by default, on every navigation.
		 */
		baseURL: "http://127.0.0.1:30785",

		/* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
		trace: "on-first-retry",
	},

	/* Configure projects for major browsers */
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				launchOptions: chromiumLaunchOptions,
			},
			testIgnore: /mobileChrome/,
		},
		{
			name: "firefox",
			use: {
				...devices["Desktop Firefox"],
				launchOptions: firefoxLaunchOptions,
			},
			/*
			 * Several Firefox instances running at once slow each other down
			 * severely (the pages freeze for up to tens of seconds), even
			 * though the CPU is not saturated. On a 16-core machine, 8 workers
			 * made 10 of the 34 tests time out, while 2 workers passed them
			 * all and finished faster.
			 */
			workers: 2,
			testIgnore: /mobileChrome/,
		},
		{
			name: "webkit",
			use: { ...devices["Desktop Safari"], userAgent: "Playwright" },
			// See the Firefox project
			workers: 2,
			/*
			 * WebKit gets 1-2.5 times slower when running together with the
			 * other browsers (the same test could take 7 or over 30 seconds),
			 * even though neither the CPU nor the GPU is saturated.
			 */
			timeout: 60000,
			expect: { timeout: 10000 },
			testIgnore: /mobileChrome/,
		},

		/* Test against mobiles. */
		{
			name: "Mobile Chrome",
			use: {
				...devices["Galaxy S5"],
				launchOptions: chromiumLaunchOptions,
			},
			testMatch: /mobileChrome/,
		},
	],

	/* Run your local dev server before starting the tests */
	webServer: {
		command: "pnpm rsbuild preview --host 127.0.0.1 --port 30785",
		url: "http://127.0.0.1:30785",
		reuseExistingServer: !process.env.CI,
	},
});
