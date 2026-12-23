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
				<div style="width: 100px;" :class="{ resizing: dimensions }">
					{{ $t('panel.flaps.type') }}: {{ flapCount }}
				</div>
				<div style="width: 100px;" :class="{ resizing: dimensions }">
					{{ $t('panel.rivers.type') }}: {{ Studio.project.design.layout.riverCount }}
				</div>
				<div
					v-if="Studio.project.design.layout.invalidCount"
					style="width: 200px;"
					:class="{ resizing: dimensions }"
				>
					<span class="text-danger"><i class="fas fa-exclamation-triangle"/></span>
					{{ $t('status.invalid') }}: {{ Studio.project.design.layout.invalidCount }}
				</div>
			</template>
			<div v-else style="width: 200px;" :class="{ resizing: dimensions }">
				{{ $t('panel.vertices.type') }}: {{ vertexCount }}
			</div>
			<div v-if="dimensions">{{ dimensions }}</div>
		</div>
	</footer>
</template>

<script setup lang="ts">
	import { computed } from "vue";

	import Studio from "app/services/studioService";
	import { isTouch } from "app/shared/constants";
	import { GridType } from "shared/json/enum";

	defineOptions({ name: "Statusbar" });

	const type = computed(() => Studio.selections[0]?.type ?? "");

	const flapCount = computed(() => {
		if(!Studio.project) return "";
		const selected = type.value == "Flap" ? Studio.selections.length + " / " : "";
		return selected + Studio.project.design.layout.flapCount;
	});

	/** The dimensions of what is being resized, if any. */
	const dimensions = computed(() => {
		const flap = Studio.resizingFlap;
		if(flap) {
			return format("panel.flap", {
				radius: flap.radius, width: flap.width, height: flap.height,
			});
		}
		const sheet = Studio.resizingSheet;
		if(!sheet) return "";
		const { width, height } = sheet;
		return format("panel.design",
			sheet.type == GridType.diagonal ? { size: width } : { width, height }
		);
	});

	function format(group: string, values: Record<string, number>): string {
		return Object.entries(values)
			.map(([key, value]) => `${i18n.t(group + "." + key)}: ${value}`)
			.join(", ");
	}

	const vertexCount = computed(() => {
		if(!Studio.project) return "";
		const selected = type.value == "Vertex" ? Studio.selections.length + " / " : "";
		return selected + Studio.project.design.tree.vertexCount;
	});

</script>

<style scoped>
	/* Make room for the dimensions during resizing in the mobile layout */
	@media (width <= 100vh), (width < 700px) {
		.resizing {
			display: none;
		}
	}
</style>
