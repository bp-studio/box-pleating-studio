let gpu: string | undefined | null = null;

/**
 * The name of the GPU (or the renderer) as reported by WebGL.
 * Uses a temporary context to avoid interfering with the rendering.
 */
export function getGpu(): string | undefined {
	if(gpu !== null) return gpu;
	try {
		const gl = document.createElement("canvas").getContext("webgl");
		if(!gl) return gpu = undefined;
		const ext = gl.getExtension("WEBGL_debug_renderer_info");
		gpu = String(gl.getParameter(
			ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER
		));
		gl.getExtension("WEBGL_lose_context")?.loseContext();
		return gpu;
	} catch {
		return gpu = undefined;
	}
}

/**
 * The renderers that run entirely on the CPU, such as the fallback of Windows
 * when there's no usable GPU driver (typically in virtual machines).
 */
const SOFTWARE_RENDERERS =
	/Basic Render Driver|SwiftShader|llvmpipe|softpipe|Software/i;

/** Whether the graphics are rendered by the CPU. */
export function isSoftwareRendering(): boolean {
	const name = getGpu();
	return name !== undefined && SOFTWARE_RENDERERS.test(name);
}
