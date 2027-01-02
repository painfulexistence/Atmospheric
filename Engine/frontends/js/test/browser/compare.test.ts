import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, compare, hasBuild, setups } from './harness.js';
import { scenes } from './scenes.js';

const out = 'test/browser/out';

for (const { backend, isolated, build } of setups) {
    describe.skipIf(!hasBuild(build))(`${build}: the same picture as PixiJS`, () => {
        let harness: Harness;
        beforeAll(async () => {
            mkdirSync(out, { recursive: true });
            harness = await Harness.start({ backend, isolated });
        });
        afterAll(() => harness?.stop());

        const all = Object.keys(scenes).map((scene) => [scene, 1] as const);
        const sharp = ['filters', 'shaders', 'targets', 'pictureMasks', 'cached'].map((scene) => [scene, 2] as const);
        it.each([...all, ...sharp])('%s ×%i', async (scene, resolution) => {
            // The engine does not smooth the edges of the stage on WebGPU.
            const antialias = backend === 'webgpu' ? 'off' : 'on';
            // PixiJS draws with WebGL in both: it is the reference, not what is tested.
            const draw = async (lib: string, preference: string): Promise<PNG> => {
                const { page, problems } = await harness.open({
                    lib,
                    scene,
                    preference,
                    antialias,
                    resolution: String(resolution),
                });
                const picture = await harness.shoot(page);
                expect(problems).toEqual([]);
                await page.close();
                return picture;
            };
            const theirs = await draw('pixi', 'webgl');
            const ours = await draw('atmos', backend);
            const { share, solid, image } = compare(theirs, ours);
            for (const [name, picture] of Object.entries({ theirs, ours, diff: image })) {
                writeFileSync(`${out}/${build}-${scene}@${resolution}-${name}.png`, PNG.sync.write(picture));
            }
            expect(solid, 'pixels inside shapes').toBeLessThan(0.0005);
            expect(share, 'pixels in all').toBeLessThan(0.01);
        });
    });
}
