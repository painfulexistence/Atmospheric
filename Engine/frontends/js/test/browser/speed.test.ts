import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as Atmos from '../../src/index.js';
import { Harness, hasBuild, setups } from './harness.js';

declare const app: Atmos.Application;
declare const PIXI: typeof Atmos;

type Kind = 'sprites' | 'drawings' | 'many textures' | 'under a mask' | 'coming and going';

/** Milliseconds the page is busy with one frame in which everything moves: the median of a few. */
async function measure(kind: Kind): Promise<number> {
    const count = 10_000;
    const pictures = Array.from({ length: kind === 'many textures' ? 40 : 1 }, (_, i) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const c = canvas.getContext('2d')!;
        c.fillStyle = `hsl(${i * 9} 80% 60%)`;
        c.fillRect(0, 0, 8, 8);
        return PIXI.Texture.from(canvas);
    });
    const shape = new PIXI.GraphicsContext().circle(4, 4, 4).fill(0xffffff);
    const make = (i: number): Atmos.Container => {
        const view = kind === 'drawings' ? new PIXI.Graphics(shape) : new PIXI.Sprite(pictures[i % pictures.length]!);
        view.scale.set(0.25);
        view.position.set((i * 37) % 480, (i * 91) % 320);
        return view;
    };
    const groups = Array.from({ length: count / 100 }, () => app.stage.addChild(new PIXI.Container()));
    const views = Array.from({ length: count }, (_, i) => groups[Math.floor(i / 100)]!.addChild(make(i)));
    if (kind === 'under a mask') app.stage.mask = app.stage.addChild(new PIXI.Graphics().circle(240, 160, 140).fill(0xffffff));

    const times: number[] = [];
    for (let frame = 0; frame < 40; frame++) {
        const start = performance.now();
        if (kind === 'coming and going') {
            for (let i = frame % 10; i < count; i += 10) {
                const group = views[i]!.parent!;
                views[i]!.destroy();
                views[i] = group.addChild(make(i));
            }
        } else {
            views.forEach((view, i) => {
                view.x += (i % 3) - 1;
                view.y += (i % 5) - 2;
            });
        }
        app.render();
        times.push(performance.now() - start);
        await new Promise(requestAnimationFrame);
    }
    return times.slice(10).sort((a, b) => a - b)[15]!;
}

/** The same for boxes in the 3D world: with all of them moving, and with none. */
async function measure3D(): Promise<{ moving: number; still: number }> {
    const { world } = app;
    world.spawn({ position: [0, 0, 50] }).addCamera({ fov: 60 });
    const box = world.createBox();
    const material = world.createMaterial({ color: 0xff8000 });
    const boxes = Array.from({ length: 10_000 }, (_, i) =>
        world.spawn({ position: [((i * 37) % 400) / 10 - 20, ((i * 91) % 400) / 10 - 20, 0], scale: 0.1 }).addMesh(box, material),
    );
    const times = { moving: [] as number[], still: [] as number[] };
    for (const kind of ['moving', 'still'] as const)
        for (let frame = 0; frame < 30; frame++) {
            const start = performance.now();
            if (kind === 'moving') for (const entity of boxes) entity.x += frame % 2 ? 0.01 : -0.01;
            app.render();
            times[kind].push(performance.now() - start);
            await new Promise(requestAnimationFrame);
        }
    const middle = (list: number[]): number => list.slice(10).sort((a, b) => a - b)[10]!;
    return { moving: middle(times.moving), still: middle(times.still) };
}

for (const { backend, isolated, build } of setups) {
    describe.skipIf(!hasBuild(build))(`${build}: speed`, () => {
        let harness: Harness;
        beforeAll(async () => void (harness = await Harness.start({ backend, isolated })));
        afterAll(() => harness?.stop());

        // Compared on the same machine, one after the other: what is measured is our work on
        // the page's thread, not that of the graphics card.
        it.each<Kind>(['sprites', 'drawings', 'many textures', 'under a mask', 'coming and going'])(
            'keeps up with PixiJS with %s',
            async (kind) => {
                const times: Record<string, number> = {};
                for (const lib of ['pixi', 'atmos']) {
                    const { page } = await harness.open({ lib, preference: backend });
                    times[lib] = await page.evaluate(measure, kind);
                    await page.close();
                }
                console.log(`${build}, ${kind}: ${times.atmos!.toFixed(1)} ms, PixiJS ${times.pixi!.toFixed(1)} ms`);
                // Usually far below; the rest is for what else the machine is doing.
                expect(times.atmos).toBeLessThan(times.pixi! * 1.25);
            },
        );

        // PixiJS has no 3D world; its sprites are the yardstick for how fast the machine is.
        it('moves boxes in 3D about as fast as PixiJS moves sprites', async () => {
            const pixi = await harness.open({ lib: 'pixi', preference: backend });
            const sprites = await pixi.page.evaluate(measure, 'sprites' as const);
            await pixi.page.close();
            const { page } = await harness.open({ preference: backend });
            const { moving, still } = await page.evaluate(measure3D);
            await page.close();
            console.log(`${build}, boxes in 3D: ${moving.toFixed(1)} ms, still ${still.toFixed(1)} ms, PixiJS ${sprites.toFixed(1)} ms`);
            expect(moving).toBeLessThan(sprites * 2);
            expect(still, 'what does not move is not worked on').toBeLessThan(moving);
        });
    });
}
