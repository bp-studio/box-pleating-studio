import { computed, reactive, shallowRef } from "vue";

import { defaultTitle } from "app/shared/constants";
import Dialogs from "./dialogService";
import Toast from "./toastService";

import type { Stretch } from "client/project/components/layout/stretch";
import type { Project } from "client/project/project";
import type { ComputedRef, UnwrapNestedRefs } from "vue";
import type { DirectionKey } from "shared/types/types";
import type { StudioOptions } from "client/options";
import type { Device } from "client/project/components/layout/device";
import type { Sheet } from "client/project/components/sheet";

/** Before the Studio is initialized, use a default value as placeholder. */
function proxy<T>(target: Action<T>, defaultValue: T): ComputedRef<T> {
	return computed(
		() => StudioService.initialized.value ? target() : defaultValue
	);
}

/**
 * If we're currently in the middle of an operation.
 * Used for throttling.
 */
let executing = false;

//=================================================================
/**
 * {@link StudioService} manages the initialization of BP Studio and bridging.
 */
//=================================================================
namespace StudioService {

	/** If the Studio has been initialized. */
	export const initialized = shallowRef(false);

	/** Hooks for setup options. */
	export const $onSetupOptions: Consumer<StudioOptions>[] = [];

	/** The {@link Project} that is currently selected. */
	export const project = proxy(() => {
		const proj = bp.projects.current.value;
		const title = proj?.design.title;
		document.title = defaultTitle + (title ? " - " + title : "");
		return proj;
	}, null);

	/** Initialize the Client, and return whether it was successful. */
	export async function init(): Promise<boolean> {
		try {
			Object.defineProperty(window, "bp", {
				writable: false,
				value: await import(/* webpackChunkName: "client" */ "client/main"),
			});
		} catch {
			return false;
		}

		await scheduler.yield();
		await bp.init();
		await scheduler.yield();

		// Setup the bridges
		bp.options.onLongPress = () => showPanel.value = true;
		bp.options.onDrag = () => showPanel.value = false;
		bp.options.onDeprecate = (title?: string) => {
			const t = title || i18n.t("keyword.untitled");
			const message = i18n.t("message.oldVersion", [t]);
			Dialogs.alert(message);
		};
		for(const setup of $onSetupOptions) setup(bp.options);

		if(errMgr.ok()) initialized.value = true;
		return true;
	}

	export const mpSupported = proxy(() => bp.plugins.mpSupported.value, false);
	export const style = proxy(() => bp.style, null!);
	export const mouseCoordinates =
		proxy(() => bp.mouseCoordinates.value, null);
	export const selections = proxy(() => bp.selection.selections, []);
	export const selection = computed(() => selections.value[0] ?? null);
	export const stretch = computed(() => {
		const type = selection.value.type;
		if(type == "Stretch") return selection.value as Stretch;
		if(type == "Device") return (selection.value as Device).stretch;
		return null;
	});

	export const plugins = proxy(() => bp.plugins, null!);

	export const draggableSelected =
		proxy(() => bp.selection.draggables.value.length > 0, false);
	export const isDragging = proxy(() => bp.drag.isDragging.value, false);
	export const resizingFlap =
		proxy(() => bp.drag.resizingFlap.value, null);
	export const resizingSheet =
		proxy(() => bp.drag.resizingSheet.value, null);
	export const shouldTakeOverContextHandling =
		proxy(() => bp.shouldTakeOverContextHandling, () => false);

	export const history = proxy(() => bp.history, {
		canUndo: false,
		canRedo: false,
		undo() { /* */ },
		redo() { /* */ },
		notify() { /* */ },
		notifyAll() { /* */ },
	});

	export async function execute(
		action: Action<Promise<void>>
	): Promise<void> {
		if(executing) return; // ignore rapid execution
		try {
			executing = true;
			await action();
		} finally {
			// Need to consider the possibility of errors
			// eslint-disable-next-line require-atomic-updates
			executing = false;
		}
	}

	////////////////////////////////////////////////////////////////////////////
	// Modal control
	////////////////////////////////////////////////////////////////////////////

	// Workspace should not be interactive if any modal is opened.
	let modalCount = 0;
	document.body.addEventListener("show.bs.modal", () => {
		if(modalCount++ == 0) bp?.setInteractive(false);
	});
	document.body.addEventListener("hidden.bs.modal", () => {
		if(--modalCount == 0) bp?.setInteractive(true);
	});

	////////////////////////////////////////////////////////////////////////////
	// Delegate methods
	////////////////////////////////////////////////////////////////////////////

	export function beforePrint(): Promise<void> {
		return bp.beforePrint(null);
	}
	export function selectAll(): void {
		bp.selection.selectAll();
	}
	export function unselectAll(): void {
		bp.selection.clear();
	}
	export function del(): void {
		const proj = project.value;
		if(!proj) return;
		execute(() => proj.design.delete());
	}
	export function copy(): void {
		const design = project.value?.design;
		if(!design?.canCopy) return;
		if(!design.copy()) Toast.show(i18n.t("message.nothingCopied"));
	}
	export function cut(): void {
		const design = project.value?.design;
		if(!design?.canCopy) return;
		execute(async () => {
			if(!await design.cut()) Toast.show(i18n.t("message.nothingCopied"));
		});
	}
	export function paste(): void {
		const design = project.value?.design;
		if(!design?.canPaste) return;
		execute(() => design.paste());
	}
	/**
	 * Rotate the sheet, or only the selected objects if any (see
	 * {@link Sheet.rotate}).
	 */
	export function rotate(by: Sign): void {
		const sheet = project.value?.design.sheet;
		if(sheet && !sheet.rotate(by)) Toast.show(i18n.t("message.cannotFit"));
	}
	/**
	 * Flip the sheet, or only the selected objects if any (see
	 * {@link Sheet.flip}).
	 */
	export function flip(horizontal: boolean): void {
		const sheet = project.value?.design.sheet;
		if(sheet && !sheet.flip(horizontal)) {
			Toast.show(i18n.t("message.cannotFit"));
		}
	}
	export function svg(proj: Project, includeHidden: boolean): Promise<Blob> {
		return Promise.resolve(bp.svg(proj, includeHidden));
	}
	export function png(proj: Project): Promise<Blob> {
		return bp.png(proj);
	}
	export function copyPNG(): Promise<void> {
		return bp.copyPNG();
	}
	/** @returns What is moved, or `null` if nothing is moved. */
	export function dragByKey(key: DirectionKey): string | null {
		return bp.drag.dragByKey(key);
	}
}

export const showPanel = shallowRef(false);

export default
	<Readonly<UnwrapNestedRefs<typeof StudioService>>>reactive(StudioService);
