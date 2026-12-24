///<reference lib="WebWorker" />

import { Bridge } from "./bridge";

import type { OptimizerRequest } from "./types";
import type { OptimizerInstance } from "lib/optimizer/types";

/** The builds of the optimizer. */
type Build = "dist_mp" | "dist";

let interruptResolve = (_: boolean): void => { /* */ };
let buffer: Uint8Array<ArrayBufferLike>;

/**
 * Whether the optimizer has initialized. Before that, the errors are collected
 * as the reason of the failure, instead of being sent as those of solving.
 */
let initialized = false;
let initErrors: string[] = [];

// Decide the wasm build to use. The multi-threaded build could still fail to
// initialize (for example, Safari 16 fails to reserve the shared memory), in
// which case we fall back to the single-threaded one.
const builds: Build[] = checkMPSupport() ? ["dist_mp", "dist"] : ["dist"];
let bridge: Bridge | undefined;
for(const build of builds) {
	try {
		initErrors = [];
		// eslint-disable-next-line no-await-in-loop -- tried one by one
		bridge = new Bridge(await load(build));
		if(build == "dist_mp") postMessage({ event: "mp" }); // Inform the UI
		break;
	} catch(e) {
		const msg = e instanceof Error ? e.message : String(e);
		const message = [...initErrors, msg].join("\n");
		console.log(message);
		postMessage({ event: "loadError", data: { build, message } });
	}
}

if(bridge) listen(bridge);
else postMessage({ event: "initError" });

async function load(build: Build): Promise<OptimizerInstance> {
	const module = build == "dist_mp" ?
		await import("lib/optimizer/dist_mp/optimizer") :
		await import("lib/optimizer/dist/optimizer");

	// We explicitly pass this to Emscripten, preventing circular reference.
	const url = new URL("lib/optimizer/dist_mp/optimizer", import.meta.url).toString();

	return module.default({
		mainScriptUrlOrBlob: url,

		print: (msg: string) => {
			if(msg == "Optimizer ready") {
				console.log(msg);
				initialized = true;
				postMessage({ event: "init" });
			} else if(msg.startsWith("{")) {
				postMessage(msg); // Leave the parsing to the main thread
			} else {
				/// #if DEBUG
				console.log(msg);
				/// #endif
			}
		},
		printErr: (err: string) => {
			if(initialized) postMessage({ error: err });
			else initErrors.push(err);
		},

		////////////////////////////////////////////////////////////////////////

		checkInterruptAsync: () => new Promise(resolve => {
			interruptResolve = resolve;

			// if any message comes in when the thread is blocked,
			// it will be executed before setTimeout
			setTimeout(() => resolve(false), 0);
		}),
		checkInterrupt: () => {
			const result = buffer[0];
			buffer[0] = 0;
			return result;
		},
	});
}

function listen(optimizer: Bridge): void {
	addEventListener("message", async event => {
		const data = event.data as OptimizerRequest;
		if(data.command == "buffer") {
			buffer = data.buffer!;
			/// #if DEBUG
			console.log("InterruptBuffer ready");
			/// #endif
		}
		if(data.command == "skip") interruptResolve(true);
		if(data.command == "start") {
			try {
				/// #if DEBUG
				console.log(data);
				/// #endif

				console.time("optimize");
				const result = await optimizer.solve(data);
				console.log(result);
				console.timeEnd("optimize");

				postMessage({ result });
			} catch(e) {
				const msg = e instanceof Error ? e.message : "unknown error";
				postMessage({ error: msg });
			}
		}
	});
}

/**
 * Check if multiple processing can be supported.
 */
function checkMPSupport(): boolean {
	// SharedArrayBuffer is required
	if(typeof SharedArrayBuffer === "undefined") return false;

	// SimpleOMP uses hardwareConcurrency as default thread pool size,
	// so it is necessary that it has a valid value greater than 1.
	if(!(navigator.hardwareConcurrency > 1)) return false;

	try {
		// check if nested worker is supported
		const blob = new Blob(["self.onmessage = () => {}"], { type: "application/javascript" });
		const url = URL.createObjectURL(blob);
		const worker = new Worker(url);
		worker.terminate();
		return true;
	} catch {
		return false;
	}
}
