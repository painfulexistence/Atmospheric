import { columnsMoved } from '../scene/nodes.js';
import type { EngineModule } from './module.js';

export interface EngineOptions {
    /** Where the folders of the engine builds are. The package's own `engine/` when left out. */
    engineUrl?: string;
    /**
     * Use worker threads for physics, assets and culling. On by default wherever
     * the page allows it: it has to be served with the headers
     * `Cross-Origin-Opener-Policy: same-origin` and
     * `Cross-Origin-Embedder-Policy: require-corp`. Without them the
     * single-threaded build is loaded, which does everything the other does.
     */
    threads?: boolean;
    preference?: 'webgl' | 'webgpu' | 'canvas' | ('webgl' | 'webgpu' | 'canvas')[];
}

// Kept apart from `new URL`: bundlers take the two together for a file to copy.
// The Vite plugin replaces that address (see vite.ts).
const here = import.meta.url;

/** Which of the four builds fits this page. */
export async function chooseBuild({ threads = true, preference = 'webgl' }: EngineOptions): Promise<string> {
    const canShare = globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
    const suffix = threads && canShare ? '-threads' : '';
    const wanted = [preference].flat()[0];
    const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    const hasGPU = wanted === 'webgpu' && !!gpu && !!(await gpu.requestAdapter().catch(() => null));
    return (hasGPU ? 'webgpu' : 'webgl') + suffix;
}

/** Loads a build and starts its runtime; the application itself comes after. */
export async function loadEngine(canvas: HTMLCanvasElement, options: EngineOptions): Promise<EngineModule> {
    const build = await chooseBuild(options);
    const folder = options.engineUrl
        ? new URL(options.engineUrl.replace(/\/?$/, '/'), document.baseURI).href
        : new URL('../../engine/', here).href;
    const url = `${folder}${build}/atmos.js`;
    const { default: start } = (await import(/* @vite-ignore */ url)) as {
        default: (options: object) => Promise<EngineModule>;
    };
    let heap: Uint8Array;
    return start({
        // The engine sets this again whenever its memory becomes another buffer.
        get HEAPU8(): Uint8Array {
            return heap;
        },
        set HEAPU8(value: Uint8Array) {
            heap = value;
            columnsMoved(this as unknown as EngineModule);
        },
        canvas,
        locateFile: (file: string) => `${folder}${build}/${file}`,
        // A worker may only start from a script of the same origin.
        mainScriptUrlOrBlob: url,
        printErr: (...text: unknown[]) => console.warn('[atmospheric]', ...text),
    });
}
