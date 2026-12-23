<template>
	<footer class="py-1 px-3">
		<div v-if="Studio.project" class="d-flex">
			<div v-if="!isTouch" style="width: 80px;">
				<i class="fas fa-mouse-pointer me-2"/>
				<span v-if="Studio.mouseCoordinates">
					{{ Studio.mouseCoordinates.x }}, {{ Studio.mouseCoordinates.y }}
				</span>
			</div>
			<template v-if="Studio.project.design.mode == 'layout'">
				<div style="width: 100px;" :class="{ resizing: Studio.resizingFlap }">
					{{ $t('panel.flaps.type') }}: {{ flapCount }}
				</div>
				<div style="width: 100px;" :class="{ resizing: Studio.resizingFlap }">
					{{ $t('panel.rivers.type') }}: {{ Studio.project.design.layout.riverCount }}
				</div>
				<div
					v-if="Studio.project.design.layout.invalidCount"
					style="width: 200px;"
					:class="{ resizing: Studio.resizingFlap }"
				>
					<span class="text-danger"><i class="fas fa-exclamation-triangle"/></span>
					{{ $t('status.invalid') }}: {{ Studio.project.design.layout.invalidCount }}
				</div>
				<div v-if="Studio.resizingFlap">
					{{ $t('panel.flap.radius') }}: {{ Studio.resizingFlap.radius }},
					{{ $t('panel.flap.width') }}: {{ Studio.resizingFlap.width }},
					{{ $t('panel.flap.height') }}: {{ Studio.resizingFlap.height }}
				</div>
			</template>
			<div v-else style="width: 200px;">
				{{ $t('panel.vertices.type') }}: {{ vertexCount }}
			</div>
		</div>
	</footer>
</template>

<script setup lang="ts">
	import { computed } from "vue";

	import Studio from "app/services/studioService";
	import { isTouch } from "app/shared/constants";

	defineOptions({ name: "Statusbar" });

	const type = computed(() => Studio.selections[0]?.type ?? "");

	const flapCount = computed(() => {
		if(!Studio.project) return "";
		const selected = type.value == "Flap" ? Studio.selections.length + " / " : "";
		return selected + Studio.project.design.layout.flapCount;
	});

	const vertexCount = computed(() => {
		if(!Studio.project) return "";
		const selected = type.value == "Vertex" ? Studio.selections.length + " / " : "";
		return selected + Studio.project.design.tree.vertexCount;
	});

</script>

<style scoped>
	/* Make room for the dimensions of the resizing flap in the mobile layout */
	@media (width <= 100vh), (width < 700px) {
		.resizing {
			display: none;
		}
	}
</style>
