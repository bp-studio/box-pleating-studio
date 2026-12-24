<template>
	<div @touchstart.passive="down(750, $event)" @touchend="up" @touchcancel="up">
		<i :class="icon"/>
	</div>
</template>

<script setup lang="ts">

	import Studio from "app/services/studioService";
	import Analytics from "app/services/analyticsService";

	import type { DirectionKey } from "shared/types/types";

	defineOptions({ name: "KeyButton" });

	const props = defineProps<{
		dir: DirectionKey;
		icon: string;
		show: boolean;
	}>();

	const ONE_HOUR = 3600000;

	let to: number;

	const ga = Analytics.throttled("dpad", ONE_HOUR);

	function down(repeat: number, e?: Event): void {
		const SENSITIVITY = 150;
		if(props.show) {
			const target = Studio.dragByKey(props.dir);
			if(target) Analytics.input("move", "dpad", { target });
			to = setTimeout(() => down(SENSITIVITY), repeat);
		} else {
			up();
		}
	}

	function up(): void {
		ga();
		clearTimeout(to);
	}

</script>
