import { expect, test } from "../utils/test";
import { StudioPage } from "../utils/studioPage";

import type { Page } from "@playwright/test";
import type * as Studio from "client/main";

type Theme = "light" | "dark";
type Rasterization = "png" | "print";

/** The colors of each theme, see `styleService.ts` and `background.ts`. */
const COLORS: Record<Theme, { background: string, line: string }> = {
	light: { background: "#ffffff", line: "#000000" },
	dark: { background: "#1e1e1e", line: "#bbbbbb" },
};

interface Rasterized {
	/** The SVG drawn into the image. */
	svg: string;
	/** The color of the top-left pixel of the PNG, if a PNG is made. */
	corner?: string;
}

/**
 * Rasterize the current project, either as PNG (as in copying the current
 * view) or for printing, and get the SVG used along the way.
 */
async function rasterize(page: Page, kind: Rasterization): Promise<Rasterized> {
	const bpHandle = await page.evaluateHandle<typeof Studio>("bp");
	return page.evaluate(async ([bp, k]) => {
		const project = bp.projects.current.value!;
		const img = document.querySelector<HTMLImageElement>("#divWorkspace img")!;
		let corner: string | undefined;
		if(k == "png") {
			const bitmap = await createImageBitmap(await bp.png(project));
			const ctx = document.createElement("canvas").getContext("2d")!;
			ctx.drawImage(bitmap, 0, 0);
			const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
			corner = "#" + [r, g, b]
				.map(c => c.toString(16).padStart(2, "0")).join("");
		} else {
			await bp.beforePrint(project);
		}
		const svg = await (await fetch(img.src)).text();
		return { svg, corner };
	}, [bpHandle, kind] as const);
}

/**
 * Get a property of a CSS rule in the SVG,
 * where the rule may be scoped by the tag of the sheet.
 */
function getProperty(svg: string, selector: string, prop: string): string {
	const escaped = selector.replace(/\./g, "\\.");
	const pattern = String.raw`(?:^|[>}])(?:\.tree )?` + escaped +
		String.raw`\{[^}]*?\b` + prop + String.raw`:([^;}]+)`;
	return svg.match(new RegExp(pattern))?.[1] ?? `(${selector} not found)`;
}

/** The colors in which the tree is drawn in the SVG. */
function getTreeColors(svg: string): Record<string, string> {
	return {
		edge: getProperty(svg, ".edge", "stroke"),
		label: getProperty(svg, ".label", "fill"),
		glow: getProperty(svg, ".glow", "fill"),
	};
}

/** The expected colors of the tree in the given theme. */
function treeColorsOf(theme: Theme): Record<string, string> {
	const { background, line } = COLORS[theme];
	// The glow around the labels blends into the background
	return { edge: line, label: line, glow: background };
}

for(const theme of ["light", "dark"] as const) {
	test.describe(`In ${theme} mode`, () => {
		test.use({ colorScheme: theme });

		test.beforeEach(async ({ page }) => {
			await page.goto("/");
			await new StudioPage(page).newProject();
		});

		test("PNG follows the theme", async ({ page }) => {
			const { svg, corner } = await rasterize(page, "png");
			expect(corner).toBe(COLORS[theme].background);
			expect(getTreeColors(svg)).toEqual(treeColorsOf(theme));
		});

		test("Printing is always in light mode", async ({ page }) => {
			const { svg } = await rasterize(page, "print");
			expect(getTreeColors(svg)).toEqual(treeColorsOf("light"));
		});
	});
}
