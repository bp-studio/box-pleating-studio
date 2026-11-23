<template>
	<nav class="btn-toolbar p-2">
		<Suspense>
			<Menus/>
			<template #fallback>
				<StubMenu/>
			</template>
		</Suspense>

		<div class="btn-group me-2" role="toolbar">
			<button
				type="button"
				class="btn btn-primary"
				:class="{ active: isMode('tree') }"
				:title="$t('toolbar.view.tree') + hk('v', 't', true)"
				:disabled="!Studio.project"
				@click="toTree"
			>
				<i class="bp-tree"/>
			</button>
			<button
				type="button"
				class="btn btn-primary"
				:class="{ active: isMode('layout') }"
				:title="$t('toolbar.view.layout') + hk('v', 'l', true)"
				:disabled="!Studio.project"
				@click="toLayout"
			>
				<i class="bp-layout"/>
			</button>
			<button
				v-if="canSplit"
				type="button"
				class="btn btn-primary"
				:class="{ active: Studio.project?.design.split }"
				:title="$t('toolbar.view.split') + hk('v', 's', true)"
				:disabled="!Studio.project"
				@click="toSplit"
			>
				<i class="bp-split"/>
			</button>
		</div>

		<TabBar v-if="phase >= 5"/>
		<div v-else class="flex-grow-1"/>

		<div id="panelToggle" class="btn-group">
			<button
				type="button"
				class="btn btn-primary"
				:title="$t('toolbar.panel')"
				:disabled="!Studio.project"
				@click="toggle"
			>
				<i class="bp-sliders-h"/>
			</button>
		</div>
	</nav>
</template>

<script setup lang="ts">

	import { phase, asyncComp } from "app/misc/phase";
	import Studio, { showPanel } from "app/services/studioService";
	import { hk } from "app/services/customHotkeyService";
	import Analytics from "app/services/analyticsService";
	import { canSplit } from "app/misc/canSplit";
	import StubMenu from "@/toolbar/stubMenu.vue";
	import TabBar from "./components/tabBar.vue";

	import type { DesignMode } from "shared/json";

	defineOptions({ name: "Toolbar" });

	const Menus = asyncComp(() => import("./menus.vue"), true);

	function toggle(): void {
		showPanel.value = !showPanel.value;
	}

	/** Whether the given single view is shown (that is, not split). */
	function isMode(mode: DesignMode): boolean {
		const design = Studio.project?.design;
		return Boolean(design && !design.split && design.mode == mode);
	}

	function toLayout(): void {
		if(!Studio.project) return;
		Analytics.input("mode", "toolbar");
		Studio.project.design.split = false;
		Studio.project.design.mode = "layout";
	}

	function toTree(): void {
		if(!Studio.project) return;
		Analytics.input("mode", "toolbar");
		Studio.project.design.split = false;
		Studio.project.design.mode = "tree";
	}

	function toSplit(): void {
		if(!Studio.project) return;
		Analytics.input("mode", "toolbar");
		Studio.project.design.split = true;
	}

</script>
