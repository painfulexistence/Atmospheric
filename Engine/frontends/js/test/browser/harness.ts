import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, chromium } from 'playwright';
import { PNG } from 'pngjs';
import { type ViteDevServer, createServer } from 'vite';

export type Backend = 'webgl' | 'webgpu';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const hasBuild = (name: string): boolean => existsSync(`${root}engine/${name}/atmos.js`);

// Software rendering, so that the same pixels come out on every machine.
export const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--mute-audio'];
const webgpu = [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
    '--use-webgpu-adapter=swiftshader',
];

/** Every build, and the page that makes the loader choose it. */
export const setups: { backend: Backend; isolated: boolean; build: string }[] = [
    { backend: 'webgl', isolated: true, build: 'webgl-threads' },
    { backend: 'webgl', isolated: false, build: 'webgl' },
    { backend: 'webgpu', isolated: true, build: 'webgpu-threads' },
    { backend: 'webgpu', isolated: false, build: 'webgpu' },
];

/** A page server and a browser, for one test file. */
export class Harness {
    private constructor(
        private readonly server: ViteDevServer,
        private readonly browser: Browser,
        readonly origin: string,
    ) {}

    static async start({ isolated = true, backend = 'webgl' }: { isolated?: boolean; backend?: Backend } = {}) {
        const headers: Record<string, string> = isolated
            ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }
            : {};
        const server = await createServer({
            root,
            logLevel: 'error',
            configFile: false,
            server: { port: 0, headers, hmr: false, watch: null },
            optimizeDeps: { include: ['pixi.js', 'pixi.js/advanced-blend-modes', 'earcut', 'eventemitter3'], entries: [] },
            cacheDir: `node_modules/.vite-${backend}-${isolated}`,
        });
        await server.listen();
        const browser = await chromium.launch({
            executablePath: process.env.CHROMIUM_PATH || undefined,
            args: backend === 'webgpu' ? [...args, ...webgpu] : args,
        });
        return new Harness(server, browser, server.resolvedUrls!.local[0]!);
    }

    async stop(): Promise<void> {
        await this.browser.close();
        await this.server.close();
    }

    async open(query: Record<string, string>): Promise<{ page: Page; problems: string[] }> {
        const page = await this.browser.newPage({ viewport: { width: 500, height: 340 } });
        const problems: string[] = [];
        page.on('pageerror', (error) => problems.push(String(error)));
        page.on('console', (message) => {
            // What WebGPU does not accept is only a warning there, and then nothing is drawn.
            const isInvalid = message.type() === 'warning' && /\binvalid\b|WGSL/i.test(message.text());
            if (message.type() === 'error' || isInvalid) problems.push(message.text());
        });
        await page.goto(`${this.origin}test/browser/index.html?${new URLSearchParams(query)}`);
        await page.waitForFunction('window.ready === true', undefined, { timeout: 60_000 }).catch((error) => {
            throw new Error(`The page did not get ready: ${problems.join('\n') || error}`);
        });
        return { page, problems };
    }

    /** What is on the canvas, by way of a screenshot: both libraries the same. */
    async shoot(page: Page): Promise<PNG> {
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        return PNG.sync.read(await page.locator('canvas').screenshot());
    }
}

export interface Difference {
    /** Part of the pixels that differ visibly. */
    share: number;
    /** The same for pixels away from every edge, where antialiasing plays no part. */
    solid: number;
    image: PNG;
}

/** Compares two pictures. A pixel differs when a channel is off by more than `tolerance`. */
export function compare(a: PNG, b: PNG, tolerance = 24): Difference {
    if (a.width !== b.width || a.height !== b.height) {
        throw new Error(`Sizes differ: ${a.width}×${a.height} and ${b.width}×${b.height}`);
    }
    const { width, height } = a;
    const image = new PNG({ width, height });
    const off = (i: number, j: number, one: PNG, two: PNG): boolean => {
        for (let k = 0; k < 3; k++) if (Math.abs(one.data[i + k]! - two.data[j + k]!) > tolerance) return true;
        return false;
    };
    let differ = 0;
    let solid = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const isOff = off(i, i, a, b);
            let isEdge = false;
            for (let dy = -1; dy <= 1 && !isEdge; dy++) {
                for (let dx = -1; dx <= 1 && !isEdge; dx++) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                    isEdge = off(i, (ny * width + nx) * 4, a, a);
                }
            }
            if (isOff) differ++;
            if (isOff && !isEdge) solid++;
            const gray = (a.data[i]! + a.data[i + 1]! + a.data[i + 2]!) / 12;
            image.data.set(isOff ? (isEdge ? [255, 200, 0, 255] : [255, 0, 0, 255]) : [gray, gray, gray, 255], i);
        }
    }
    return { share: differ / (width * height), solid: solid / (width * height), image };
}
