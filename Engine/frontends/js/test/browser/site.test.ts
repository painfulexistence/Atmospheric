import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import { build, createServer, preview } from 'vite';
import { describe, expect, it } from 'vitest';
import { atmospheric } from '../../dist/vite.js';
import { args, hasBuild } from './harness.js';

const root = fileURLToPath(new URL('./site', import.meta.url));
const isOurs = (url: string): boolean => url.endsWith('/atmos.js');

/** Opens the site and returns the engine script it loaded and the colour of two points. */
async function visit(origin: string): Promise<{ script: string; colors: number[][] }> {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args });
    try {
        const page = await browser.newPage();
        let script = '';
        page.on('request', (request) => {
            if (isOurs(request.url()) && !script) script = request.url().slice(origin.length);
        });
        await page.goto(origin);
        await page.waitForFunction('window.ready === true', undefined, { timeout: 30_000 });
        const { data, width } = PNG.sync.read(await page.locator('canvas').screenshot());
        const at = (x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
        return { script, colors: [at(5, 5), at(40, 40)] };
    } finally {
        await browser.close();
    }
}

const colors = [
    [0x20, 0x30, 0x40],
    [0xff, 0xcc, 0x00],
];

describe.skipIf(!hasBuild('webgl') || !hasBuild('webgl-threads'))('a site made with the Vite plugin', () => {
    it('uses threads while developing', async () => {
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'error',
            plugins: [atmospheric({ aliasPixi: true })],
            server: { port: 0, hmr: false, watch: null, fs: { strict: false } },
        });
        await server.listen();
        try {
            expect(await visit(server.resolvedUrls!.local[0]!)).toEqual({ script: 'atmospheric/webgl-threads/atmos.js', colors });
        } finally {
            await server.close();
        }
    });

    it('works from any folder of a host that sets no headers', async () => {
        const outDir = mkdtempSync(join(tmpdir(), 'atmos-site-'));
        try {
            const config = { root, base: './', configFile: false as const, logLevel: 'error' as const };
            const options = { outDir, emptyOutDir: true, target: 'esnext' };
            await build({ ...config, build: options, plugins: [atmospheric({ aliasPixi: true })] });
            const server = await preview({ ...config, build: options, preview: { port: 0 } });
            try {
                expect(await visit(server.resolvedUrls!.local[0]!)).toEqual({ script: 'atmospheric/webgl/atmos.js', colors });
            } finally {
                await server.close();
            }
        } finally {
            rmSync(outDir, { recursive: true, force: true });
        }
    });
});
