/// <reference types="@rsbuild/core/types" />

declare module "*.vue" {
	import type { DefineComponent } from "vue";

	const component: DefineComponent<object, object, unknown>;
	export default component;
}

declare module "*.md" {
	const content: string;
	export default content;
}
