<template>
	<div id="divSpinner" class="viewport" :class="{ 'shift-down': Workspace.ids.value.length, 'show': visible }">
		<div class="h-100 d-flex text-center align-items-center">
			<div class="spinner-container">
				<i class="bp-spinner fa-spin"/>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">

	import { computed, onMounted, shallowRef } from "vue";

	import { setup } from "app/services/dialogService";
	import { welcomeScreenReady } from "app/misc/phase";
	import Workspace from "app/services/workspaceService";

	defineOptions({ name: "Spinner" });

	const loading = shallowRef(false);

	/**
	 * The pre-rendered HTML shows the spinner, and in production Vue doesn't
	 * fix mismatched classes during hydration. As this component is async,
	 * it could be hydrated after the Welcome Screen is ready (depending on the
	 * timing of chunk loading), in which case the spinner would stay forever.
	 * So we keep it shown until mounted, matching the pre-rendered HTML,
	 * and let the actual state take over afterwards.
	 */
	const mounted = shallowRef(false);
	const visible = computed(() =>
		!mounted.value || !welcomeScreenReady.value || loading.value
	);

	const ONE_SECOND = 1000;

	function show(): Promise<void> {
		if(loading.value) return Promise.resolve();
		loading.value = true;

		/**
		 * In Safari, if we continue to execute JavaScript without waiting for the animation to start,
		 * The result is that the animation never appears. Using setTimeout to delay is of course one option,
		 * but we don't know exactly how long the delay is enough, and it's unnecessary waiting for other browsers,
		 * so here I set a Promise to make sure the animation starts before moving on to the next step.
		 */
		return new Promise<void>(resolve => {
			// Just to be sure we set a one second timeout to avoid Promise hanging forever
			setTimeout(() => resolve(), ONE_SECOND);
			const el = document.getElementById("divSpinner")!;
			el.addEventListener("transitionstart", () => resolve(), { once: true });
		});
	}

	function hide(): void {
		loading.value = false;
	}

	onMounted(() => {
		mounted.value = true;
		setup({
			loader: { show, hide },
		});
	});

</script>
