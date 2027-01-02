import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as Atmos from '../../src/index.js';
import { Harness, hasBuild, setups } from './harness.js';

declare const app: Atmos.Application;
declare const PIXI: typeof Atmos;

for (const { backend, isolated, build } of setups) {
    describe.skipIf(!hasBuild(build))(`${build}: beyond a still picture`, () => {
        let harness: Harness;
        let page: Page;
        let problems: string[];
        let loaded: string[];

        beforeAll(async () => {
            harness = await Harness.start({ backend, isolated });
            ({ page, problems } = await harness.open({ lib: 'atmos', preference: backend }));
            loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => entry.name));
        });
        afterAll(() => harness?.stop());

        const pixel = async (x: number, y: number): Promise<number[]> => {
            const { data, width } = await harness.shoot(page);
            return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
        };
        const clear = (): Promise<void> => page.evaluate(() => void app.stage.removeChildren());

        it('loads the build that fits the page', async () => {
            // Workers load the same script again.
            const scripts = loaded.filter((name) => name.endsWith('/atmos.js'));
            expect([...new Set(scripts.map((name) => name.split('/').at(-2)))]).toEqual([build]);
            expect(await page.evaluate(() => app.renderer.name)).toBe(backend);
        });

        it('sends pointer events to what is under the pointer', async () => {
            await page.evaluate(() => {
                const log: string[] = ((window as never as { log: string[] }).log = []);
                const group = new PIXI.Container();
                group.eventMode = 'static';
                group.on('pointerdown', () => log.push('group down'));
                const back = new PIXI.Graphics().rect(0, 0, 200, 200).fill(0x333333);
                back.eventMode = 'static';
                back.on('pointertap', () => log.push('back tap'));
                const front = new PIXI.Graphics().circle(0, 0, 40).fill(0xffffff);
                front.position.set(100, 100);
                front.eventMode = 'static';
                front.cursor = 'pointer';
                front.on('pointerover', () => log.push('over'));
                front.on('pointerout', () => log.push('out'));
                front.on('pointertap', (event) => {
                    const at = event.getLocalPosition(front);
                    log.push(`front tap ${Math.round(at.x)},${Math.round(at.y)}`);
                });
                group.addChild(back, front);
                app.stage.addChild(group);
                app.render();
            });
            await page.mouse.move(110, 90);
            expect(await page.evaluate(() => app.canvas.style.cursor)).toBe('pointer');
            await page.mouse.click(110, 90);
            await page.mouse.click(20, 20);
            expect(await page.evaluate(() => (window as never as { log: string[] }).log)).toEqual([
                'over',
                'group down',
                'front tap 10,-10',
                'out',
                'group down',
                'back tap',
            ]);
            await clear();
        });

        it('draws changes to textures, drawings and words', async () => {
            await page.evaluate(() => {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 20;
                const context = canvas.getContext('2d')!;
                context.fillStyle = '#ff0000';
                context.fillRect(0, 0, 20, 20);
                const texture = PIXI.Texture.from(canvas);
                const sprite = new PIXI.Sprite(texture);
                const drawing = new PIXI.Graphics().rect(40, 0, 20, 20).fill(0xff0000);
                app.stage.addChild(sprite, drawing);
                app.render();
                context.fillStyle = '#00ff00';
                context.fillRect(0, 0, 20, 20);
                texture.source.update();
                drawing.clear().rect(40, 0, 20, 20).fill(0x0000ff);
                app.render();
            });
            expect(await pixel(10, 10)).toEqual([0, 255, 0]);
            expect(await pixel(50, 10)).toEqual([0, 0, 255]);
            await clear();
        });

        it('keeps the stage in points when the resolution and the size change', async () => {
            const sizes = await page.evaluate(() => {
                app.renderer.resize(300, 200, 2);
                app.stage.addChild(new PIXI.Graphics().rect(280, 180, 20, 20).fill(0xff00ff));
                app.render();
                const { canvas, screen } = app;
                return [canvas.width, canvas.height, canvas.style.width, canvas.style.height, screen.width, screen.height];
            });
            expect(sizes).toEqual([600, 400, '300px', '200px', 300, 200]);
            expect(await pixel(290, 190)).toEqual([255, 0, 255]);
            await page.evaluate(() => app.renderer.resize(480, 320, 1));
            await clear();
        });

        it('does not draw again on the ticker when nothing has changed', async () => {
            const frames = await page.evaluate(async () => {
                const sprite = new PIXI.Sprite({ texture: PIXI.Texture.WHITE, width: 20, height: 20 });
                const drawing = new PIXI.Graphics().rect(30, 0, 20, 20).fill(0xffffff);
                app.stage.addChild(sprite, drawing);
                const engine = (app.renderer as never as { engine: { step(s: number, drawn: boolean): void } }).engine;
                const step = engine.step;
                let drawn = 0;
                engine.step = (seconds, isDrawn) => {
                    if (isDrawn) drawn++;
                    step.call(engine, seconds, isDrawn);
                };
                const counted = (change: () => void): number => {
                    drawn = 0;
                    change();
                    app.render(app.ticker);
                    app.render(app.ticker);
                    return drawn;
                };
                const counts = {
                    first: counted(() => {}),
                    nothing: counted(() => {}),
                    moved: counted(() => (sprite.x = 5)),
                    back: counted(() => (sprite.x = 5)),
                    tinted: counted(() => (sprite.tint = 0xff0000)),
                    hidden: counted(() => (sprite.visible = false)),
                    drawnOn: counted(() => drawing.rect(60, 0, 5, 5).fill(0xff0000)),
                    background: counted(() => (app.renderer.background.color = 0x223344)),
                    resized: counted(() => app.renderer.resize(470, 320)),
                    removed: counted(() => app.stage.removeChildren()),
                    asked: counted(() => app.render()),
                };
                app.renderer.resize(480, 320);
                engine.step = step;
                return counts;
            });
            expect(frames).toEqual({
                first: expect.any(Number),
                nothing: 0,
                moved: 1,
                back: 0,
                tinted: 1,
                hidden: 1,
                drawnOn: 1,
                background: 1,
                resized: 1,
                removed: 1,
                asked: 1,
            });
            await clear();
        });

        it('moves a 3D world with physics behind the stage', async () => {
            const result = await page.evaluate(() => {
                const { world } = app;
                const camera = world.spawn({ position: [0, 2, 8] }).addCamera({ fov: 60, lookAt: [0, 1, 0] });
                (window as never as { camera: Atmos.Entity }).camera = camera;
                world.spawn({ name: 'light' }).addLight({ type: 'directional', direction: [-0.4, -1, -0.6], ambient: 0x666666, intensity: 2 });
                const red = world.createMaterial({ color: 0xff2020 });
                const floor = world
                    .spawn({ name: 'floor', position: [0, -0.5, 0], scale: [10, 1, 10] })
                    .addMesh(world.createBox())
                    .addRigidbody({ mass: 0, size: [10, 1, 10] });
                const ball = world
                    .spawn({ name: 'ball', position: [0, 4, 0] })
                    .addMesh(world.createSphere(1), red)
                    .addRigidbody({ shape: 'sphere', radius: 1, mass: 1 });
                const hits: string[] = [];
                ball.onCollide((other) => hits.push(other.name));
                for (let i = 0; i < 180; i++) {
                    app.renderer._pendingTime = 1 / 60;
                    app.render();
                }
                const on = world.toStage(ball.position)!;
                const picked = world.pick(on);
                const below = world.raycast([3, 5, 0], [3, -5, 0]);
                app.stage.addChild(new PIXI.Graphics().rect(0, 0, 30, 30).fill(0x00ff00));
                app.render();
                return {
                    ball: ball.position,
                    hits: [...new Set(hits)],
                    on: [on.x, on.y],
                    picked: picked?.entity?.name,
                    below: [below?.entity === floor, below?.distance],
                };
            });
            expect(result.ball[1]).toBeCloseTo(1, 1);
            expect(result.hits).toEqual(['floor']);
            expect(result.picked).toBe('ball');
            expect(result.below[0]).toBe(true);
            expect(result.below[1]).toBeCloseTo(5, 1);
            const [r, g, b] = await pixel(Math.round(result.on[0]!), Math.round(result.on[1]!));
            expect(r).toBeGreaterThan(90);
            expect(r).toBeGreaterThan(2 * Math.max(g!, b!));
            expect(await pixel(15, 15), 'the stage is not touched by light or tone mapping').toEqual([0, 255, 0]);
        });

        it('loads spritesheets, models and their files', async () => {
            await page.evaluate(async () => {
                const folder = '/test/browser/assets/';
                const sheet = await PIXI.Assets.load(`${folder}sheet.json`);
                app.stage.addChild(
                    new PIXI.Sprite({ texture: sheet.textures.green, x: 10, y: 10 }),
                    new PIXI.Sprite({ texture: PIXI.Texture.from('red'), x: 40, y: 10 }),
                    new PIXI.Graphics().rect(70, 10, 16, 16).fill('rebeccapurple'),
                    new PIXI.Graphics().rect(100, 10, 16, 16).fill('hsl(120, 100%, 50%)'),
                );
                const { world } = app;
                (window as never as { camera: Atmos.Entity }).camera.destroy();
                const model = await world.loadGLTF(`${folder}quad.gltf`);
                world.spawn({ name: 'model', position: [50, 0, 0] }).addMesh(model);
                world.spawn({ name: 'model camera', position: [50, 0, 3] }).addCamera({ lookAt: [50, 0, 0] });
                app.render();
            });
            expect(await pixel(15, 15)).toEqual([0, 255, 0]);
            expect(await pixel(45, 15)).toEqual([255, 0, 0]);
            expect(await pixel(75, 15)).toEqual([0x66, 0x33, 0x99]);
            expect(await pixel(105, 15)).toEqual([0, 255, 0]);
            const { width, height } = await page.evaluate(() => ({ width: app.screen.width, height: app.screen.height }));
            const [left, right] = [await pixel(width / 2 - 40, height / 2), await pixel(width / 2 + 40, height / 2)];
            expect(left[0]).toBeGreaterThan(left[1]! + 50);
            expect(right[1]).toBeGreaterThan(right[0]! + 50);
            await clear();
        });

        it('forgets what is destroyed', async () => {
            const result = await page.evaluate(() => {
                const parent = app.world.spawn({ name: 'parent' });
                const child = app.world.spawn({ name: 'child', position: [1, 2, 3], parent });
                parent.position = [10, 0, 0];
                const at = child.worldPosition;
                parent.destroy();
                app.render();
                return { at, gone: [parent.destroyed, child.destroyed] };
            });
            expect(result).toEqual({ at: [11, 2, 3], gone: [true, true] });
            await clear();
        });

        it('shows the 3D world as it is now, with the shadows of what is out of sight', async () => {
            const { page } = await harness.open({ preference: backend });
            const look = async (x: number, y: number): Promise<number[]> => {
                const { data, width } = await harness.shoot(page);
                return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
            };
            // From above: one unit is 20 pixels at the height of the floor.
            const middle = await page.evaluate(() => {
                const { world } = app;
                const { width, height } = app.screen;
                const fov = (2 * Math.atan(height / 40 / 10) * 180) / Math.PI;
                world.spawn({ position: [0, 10, 0.01] }).addCamera({ fov, lookAt: [0, 0, 0] });
                world
                    .spawn()
                    .addLight({ type: 'directional', direction: [0.01, -1, 0], ambient: 0x202020, intensity: 2, castShadow: true, shadowDistance: 40 });
                const box = world.createBox();
                const white = world.createMaterial({ color: 0xffffff });
                const red = world.createMaterial({ color: 0xff2020 });
                const green = world.createMaterial({ color: 0x20ff20 });
                world.spawn({ position: [0, -0.5, 0], scale: [40, 1, 40] }).addMesh(box, white);
                const reds = Array.from({ length: 8 }, (_, i) =>
                    world.spawn({ position: [i - 4, 0.1, 4], scale: 0.5 }).addMesh(box, red),
                );
                const roof = world.spawn({ position: [0, 14, 0], scale: [3, 1, 3] }).addMesh(box, white);
                Object.assign(window, { reds, roof, box, green });
                app.render();
                return [width / 2, height / 2];
            });
            const [x, y] = middle as [number, number];
            type Scene = { reds: Atmos.Entity[]; roof: Atmos.Entity; box: ReturnType<Atmos.World['createBox']>; green: ReturnType<Atmos.World['createMaterial']> };
            const change = (kind: string): Promise<void> =>
                page.evaluate((kind) => {
                    const { reds, roof, box, green } = window as never as Scene;
                    if (kind === 'roof aside') roof.x = 12;
                    if (kind === 'roof back') roof.x = 0;
                    if (kind === 'roof hidden') roof.visible = false;
                    if (kind === 'reds') {
                        reds[0]!.visible = false;
                        reds[1]!.addMesh(box, green);
                        reds[2]!.destroy();
                        reds[3]!.z = 2;
                    }
                    app.render();
                }, kind);

            const shaded = (await look(x, y))[0]!;
            await change('roof aside');
            const lit = (await look(x, y))[0]!;
            expect(lit).toBeGreaterThan(shaded + 25);
            await change('roof back');
            expect((await look(x, y))[0]).toBe(shaded);
            await change('roof hidden');
            expect((await look(x, y))[0]).toBe(lit);

            const colours = async (): Promise<string> => {
                let found = '';
                for (let i = 0; i < 5; i++) {
                    const [r, g, b] = (await look(x + (i - 4) * 20, y + 80)) as [number, number, number];
                    found += r > 2 * g ? 'r' : g > 2 * r ? 'g' : Math.abs(r - b) < 40 ? '.' : '?';
                }
                return found;
            };
            expect(await colours()).toBe('rrrrr');
            await change('reds');
            expect(await colours()).toBe('.g..r');
            const [r, g] = await look(x - 20, y + 40);
            expect(r, 'the one that moved').toBeGreaterThan(2 * g!);
            await page.close();
        });

        it('lights the 3D world with lamps, their shadows and what a surface is made of', async () => {
            const { page } = await harness.open({ preference: backend });
            const look = async (x: number, y: number): Promise<number[]> => {
                const { data, width } = await harness.shoot(page);
                return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
            };
            // From above again, 20 pixels to a unit, and nothing but the lamp for light.
            const [x, y] = (await page.evaluate(() => {
                const { world } = app;
                const { width, height } = app.screen;
                const fov = (2 * Math.atan(height / 40 / 10) * 180) / Math.PI;
                world.spawn({ position: [0, 10, 0.01] }).addCamera({ fov, lookAt: [0, 0, 0] });
                world.spawn().addLight({ type: 'directional', direction: [0, -1, 0], color: 0x000000 });
                const box = world.createBox();
                const floor = world.spawn({ position: [0, -0.5, 0], scale: [40, 1, 40] }).addMesh(box, world.createMaterial());
                const lamp = world.spawn({ position: [0, 4, 0] });
                lamp.addLight({ type: 'point', color: 0xff2020, intensity: 60, castShadow: true });
                // Between the lamp and the floor to the right of it; seen from above it is at x = 1.
                const board = world.spawn({ position: [1, 2, 0], scale: [0.6, 0.1, 3] }).addMesh(box, world.createMaterial());
                Object.assign(window, { floor, lamp, board, box });
                app.render();
                return [width / 2, height / 2];
            })) as [number, number];
            type Scene = { floor: Atmos.Entity; lamp: Atmos.Entity; board: Atmos.Entity; box: Atmos.Mesh3D };
            const change = (kind: string): Promise<void> =>
                page.evaluate((kind) => {
                    const { floor, lamp, board, box } = window as never as Scene;
                    if (kind === 'board away') board.visible = false;
                    if (kind === 'board back') board.visible = true;
                    if (kind === 'lamp aside') lamp.x = -8;
                    if (kind === 'metal') floor.addMesh(box, app.world.createMaterial({ metallic: 1, roughness: 0.9 }));
                    app.render();
                }, kind);

            const lit = await look(x - 40, y);
            expect(lit[0], 'red light').toBeGreaterThan(lit[1]! + 40);
            // The board's shadow is twice as far out, on the right only.
            const shaded = await look(x + 40, y);
            expect(shaded[0]!).toBeLessThan(lit[0]! - 40);
            await change('board away');
            expect(Math.abs((await look(x + 40, y))[0]! - lit[0]!)).toBeLessThan(6);
            await change('board back');
            expect(await look(x + 40, y)).toEqual(shaded);
            await change('metal');
            const metal = await look(x - 40, y);
            expect(metal[0], 'metal shines elsewhere').toBeLessThan(lit[0]! - 15);
            await change('lamp aside');
            expect((await look(x - 40, y))[0], 'further away').toBeLessThan(metal[0]!);
            await page.close();
        });

        it('keeps the places of 3D entities where the engine has them', async () => {
            const result = await page.evaluate(() => {
                const { world } = app;
                const round = (v: number[]): number[] => v.map((n) => Math.round(n * 1000) / 1000 + 0);
                const parent = world.spawn({ position: [10, 0, 0], rotation: [0, Math.PI / 2, 0], scale: 2 });
                const child = world.spawn({ position: [0, 0, 1], parent });
                const first = round(child.worldPosition);
                parent.x += 5;
                child.z = 2;
                child.rotation = [0.1, 0.2, 0.3];
                child.scale = [1, 2, 3];
                const second = round(child.worldPosition);
                const kept = [round(child.position), round(child.rotation), round(child.scale)];
                child.parent = null;
                const freed = [round(child.position), round(child.worldPosition)];
                // A body under a parent starts where it is seen, and falls from there.
                const body = world.spawn({ position: [0, 3, 0], parent }).addRigidbody({ shape: 'sphere', radius: 0.5, mass: 1 });
                const start = round(body.worldPosition);
                for (let i = 0; i < 30; i++) {
                    app.renderer._pendingTime = 1 / 60;
                    app.render();
                }
                const end = round(body.worldPosition);
                body.position = [0, 3, 0];
                const back = round(body.worldPosition);
                for (const entity of [child, parent]) entity.destroy();
                app.render();
                return { first, second, kept, freed, start, fell: start[1]! - end[1]! > 0.5, beside: [end[0], end[2]], back };
            });
            expect(result).toEqual({
                first: [12, 0, 0],
                second: [19, 0, 0],
                kept: [[0, 0, 2], [0.1, 0.2, 0.3], [1, 2, 3]],
                freed: [[0, 0, 2], [0, 0, 2]],
                start: [15, 6, 0],
                fell: true,
                beside: [15, 0],
                back: [15, 6, 0],
            });
            await clear();
        });

        it('knows which keys are held, and leaves typing alone', async () => {
            const held = (): Promise<boolean> =>
                page.evaluate(() => {
                    app.render();
                    return app.input.isKeyDown('KeyD');
                });
            await page.keyboard.down('d');
            expect(await held()).toBe(true);
            await page.keyboard.up('d');
            expect(await held()).toBe(false);
            await page.evaluate(() => {
                const field = document.createElement('input');
                document.body.append(field);
                field.focus();
            });
            await page.keyboard.type('bad');
            await page.keyboard.press('Backspace');
            await page.keyboard.down('d');
            expect(await held()).toBe(false);
            await page.keyboard.up('d');
            expect(await page.evaluate(() => document.querySelector('input')!.value)).toBe('bad');
        });

        it('counts every mask around a turned-round one', async () => {
            await page.evaluate(() => {
                const box = (x: number, size: number) => new PIXI.Graphics().rect(x, x, size, size).fill(0xffffff);
                const masked = (inside: Atmos.Container, mask: Atmos.Graphics, inverse: boolean) => {
                    const holder = new PIXI.Container();
                    holder.addChild(inside, mask);
                    inside.setMask({ mask, inverse });
                    return holder;
                };
                const red = () => new PIXI.Graphics().rect(0, 0, 100, 100).fill(0xff0000);
                const within = masked(masked(red(), box(40, 20), true), box(20, 60), false);
                const outside = masked(masked(red(), box(40, 20), true), box(20, 30), true);
                outside.x = 100;
                app.stage.addChild(within, outside, new PIXI.Graphics().rect(0, 110, 10, 10).fill(0xff0000));
                app.render();
            });
            const isRed = async (x: number, y: number) => (await pixel(x, y))[0]! > 200;
            expect(await Promise.all([10, 30, 50, 70, 90].map((at) => isRed(at, at)))).toEqual([false, true, false, true, false]);
            expect(await Promise.all([10, 30, 45, 55, 70].map((at) => isRed(100 + at, at)))).toEqual([true, false, false, false, true]);
            expect(await isRed(5, 115)).toBe(true);
            await clear();
        });

        it('reads pictures back', async () => {
            const result = await page.evaluate(async () => {
                const drawing = new PIXI.Container();
                drawing.addChild(
                    new PIXI.Graphics().rect(0, 0, 2, 1).fill(0xff0000),
                    new PIXI.Graphics().rect(0, 1, 2, 1).fill({ color: 0x00ff00, alpha: 0.5 }),
                );
                const { extract } = app.renderer;
                const { pixels, width, height } = extract.pixels(drawing);
                const canvas = extract.canvas({ target: drawing, resolution: 2 });
                const below = canvas.getContext('2d')!.getImageData(1, 3, 1, 1).data;
                const image = await extract.image(drawing);
                // A texture of a picture, and only the part in its frame.
                const own = document.createElement('canvas');
                own.width = own.height = 4;
                const context = own.getContext('2d')!;
                context.fillStyle = '#0000ff';
                context.fillRect(2, 2, 2, 2);
                const { source } = PIXI.Texture.from(own);
                const part = new PIXI.Texture({ source, frame: new PIXI.Rectangle(1, 2, 2, 1) });
                return {
                    pixels: [...pixels],
                    size: [width, height, canvas.width, canvas.height, image.width, image.height],
                    below: [...below],
                    part: [...extract.pixels(part).pixels],
                    url: (await extract.base64({ target: drawing, format: 'webp' })).slice(0, 15),
                };
            });
            expect(result.size).toEqual([2, 2, 4, 4, 2, 2]);
            expect(result.pixels.slice(0, 8)).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
            // Multiplied by alpha in what is read, and not in a canvas.
            for (const [i, value] of [0, 128, 0, 128].entries()) {
                expect(Math.abs(result.pixels[8 + i]! - value)).toBeLessThanOrEqual(1);
            }
            expect(result.below[1]).toBeGreaterThan(250);
            expect(result.part).toEqual([0, 0, 0, 0, 0, 0, 255, 255]);
            expect(result.url).toBe('data:image/webp');
        });

        it('draws filters as they are now, over a 3D world as well', async () => {
            await page.evaluate(() => {
                const colors = new PIXI.ColorMatrixFilter();
                // A filter of several passes: it runs the other one twice.
                class Twice extends PIXI.Filter {
                    override apply(...[system, input, output, clear]: Parameters<Atmos.Filter['apply']>): void {
                        const between = PIXI.TexturePool.getSameSizeTexture(input);
                        system.applyFilter(colors, input, between, true);
                        system.applyFilter(colors, between, output, clear);
                        PIXI.TexturePool.returnTexture(between);
                    }
                }
                const square = new PIXI.Graphics().rect(0, 0, 40, 40).fill(0xffffff);
                square.filters = [new Twice()];
                app.stage.addChild(square);
                Object.assign(window, { colors, square });
                colors.brightness(0.5);
                app.render();
            });
            const isNear = (color: number[], grey: number): void => {
                for (const value of color) expect(Math.abs(value - grey)).toBeLessThanOrEqual(2);
            };
            type Mine = { colors: Atmos.ColorMatrixFilter; square: Atmos.Graphics };
            isNear(await pixel(20, 20), 64);
            const beside = await pixel(60, 20);
            await page.evaluate(() => {
                (window as never as Mine).colors.brightness(0.8);
                app.render();
            });
            isNear(await pixel(20, 20), 163);
            await page.evaluate(() => {
                const { square } = window as never as Mine;
                square.filters = [Object.assign(new PIXI.ColorMatrixFilter(), { enabled: false })];
                square.alpha = 0;
                app.render();
                square.alpha = 1;
                app.render();
            });
            isNear(await pixel(20, 20), 255);
            await page.evaluate(() => {
                (window as never as Mine).square.filters = null;
                app.render();
            });
            expect(await pixel(60, 20)).toEqual(beside);
            await clear();
        });

        it('blends with what the 3D world has behind the stage', async () => {
            await page.evaluate(() => app.render());
            const before = await pixel(20, 20);
            await page.evaluate(() => {
                const square = new PIXI.Graphics().rect(0, 0, 40, 40).fill(0xffffff);
                square.blendMode = 'difference';
                app.stage.addChild(square);
                app.render();
            });
            const after = await pixel(20, 20);
            after.forEach((value, i) => expect(Math.abs(value - (255 - before[i]!))).toBeLessThanOrEqual(2));
            await clear();
        });

        it('sorts meshes by depth anew in every frame, on the canvas and in textures', async () => {
            const draw = (near: string): Promise<void> =>
                page.evaluate((first) => {
                    app.stage.removeChildren();
                    // Values from a uniform block in GLSL, and from a storage buffer in WGSL.
                    const vertex = `#version 300 es
                        in vec2 aPosition; uniform mat3 uProjectionMatrix; uniform mat3 uTransformMatrix;
                        layout(std140) uniform look { vec4 uColor4; float uDepth; };
                        void main() {
                            gl_Position = vec4((uProjectionMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, uDepth, 1.0);
                        }`;
                    const fragment = `#version 300 es
                        precision highp float; out vec4 finalColor;
                        layout(std140) uniform look { vec4 uColor4; float uDepth; };
                        void main() { finalColor = uColor4; }`;
                    const source = `
                        struct Global { uProjectionMatrix: mat3x3<f32>, rest: array<vec4<f32>, 5> }
                        @group(0) @binding(0) var<uniform> globalUniforms: Global;
                        @group(1) @binding(0) var<uniform> localUniforms: mat3x3<f32>;
                        @group(2) @binding(0) var<storage, read> look: array<f32>;
                        @vertex fn v(@location(0) aPosition: vec2f) -> @builtin(position) vec4f {
                            let at = globalUniforms.uProjectionMatrix * localUniforms * vec3(aPosition, 1.0);
                            return vec4(at.xy, look[4], 1.0);
                        }
                        @fragment fn f() -> @location(0) vec4f { return vec4(look[0], look[1], look[2], look[3]); }`;
                    const square = (color: number[], depth: number): Atmos.Mesh => {
                        const look = new PIXI.Buffer({
                            data: new Float32Array(8),
                            usage: PIXI.BufferUsage.UNIFORM | PIXI.BufferUsage.STORAGE | PIXI.BufferUsage.COPY_DST,
                        });
                        const shader = PIXI.Shader.from({
                            gl: { vertex, fragment },
                            gpu: { vertex: { source, entryPoint: 'v' }, fragment: { source, entryPoint: 'f' } },
                            resources: { look },
                        });
                        // After it was made: what a buffer holds is followed.
                        (look.data as Float32Array).set([...color, 1, depth]);
                        look.update();
                        const positions = new Float32Array([0, 0, 40, 0, 40, 40, 0, 40]);
                        const mesh = new PIXI.Mesh({ geometry: new PIXI.MeshGeometry({ positions }), shader });
                        mesh.state.depthTest = mesh.state.depthMask = true;
                        return mesh;
                    };
                    const pair = (): Atmos.Container => {
                        const group = new PIXI.Container();
                        group.addChild(square([1, 0, 0], first === 'red' ? 0.2 : 0.8), square([0, 1, 0], 0.5));
                        return group;
                    };
                    const masked = pair();
                    const mask = new PIXI.Graphics().rect(60, 0, 20, 40).fill(0xffffff);
                    masked.x = 60;
                    masked.mask = mask;
                    const own = window as never as { target?: Atmos.RenderTexture };
                    own.target ??= PIXI.RenderTexture.create({ width: 40, height: 40, antialias: true });
                    app.renderer.render({ container: pair(), target: own.target });
                    const shown = new PIXI.Sprite(own.target);
                    shown.x = 120;
                    app.stage.addChild(pair(), masked, mask, shown);
                    app.render();
                }, near);
            for (const [near, color] of [['red', [255, 0, 0]], ['green', [0, 255, 0]], ['red', [255, 0, 0]]] as const) {
                await draw(near);
                const colors = [await pixel(20, 20), await pixel(70, 20), await pixel(140, 20)];
                expect(colors, `${near} is nearer`).toEqual([color, color, color]);
            }
            expect(await pixel(90, 20)).not.toEqual([255, 0, 0]);
            await clear();
        });

        it('follows changes to buffers and textures a shader uses', async () => {
            await page.evaluate(() => {
                const vertex = `in vec2 aPosition; uniform mat3 uProjectionMatrix; uniform mat3 uTransformMatrix;
                    void main() { gl_Position = vec4((uProjectionMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0); }`;
                const fragment = `out vec4 finalColor; uniform sampler2D uPicture; uniform float uGreen;
                    void main() { finalColor = texture(uPicture, vec2(0.5)) + vec4(0.0, uGreen, 0.0, 0.0); }`;
                const source = `
                    struct Global { uProjectionMatrix: mat3x3<f32>, rest: array<vec4<f32>, 5> }
                    struct Mine { uGreen: f32 }
                    @group(0) @binding(0) var<uniform> globalUniforms: Global;
                    @group(1) @binding(0) var<uniform> localUniforms: mat3x3<f32>;
                    @group(2) @binding(0) var uPicture: texture_2d<f32>;
                    @group(2) @binding(1) var uSampler: sampler;
                    @group(2) @binding(2) var<uniform> mine: Mine;
                    @vertex fn v(@location(0) aPosition: vec2f) -> @builtin(position) vec4f {
                        return vec4((globalUniforms.uProjectionMatrix * localUniforms * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
                    }
                    @fragment fn f() -> @location(0) vec4f {
                        return textureSample(uPicture, uSampler, vec2(0.5)) + vec4(0.0, mine.uGreen, 0.0, 0.0);
                    }`;
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 4;
                const context = canvas.getContext('2d')!;
                context.fillStyle = '#ff0000';
                context.fillRect(0, 0, 4, 4);
                const picture = PIXI.Texture.from(canvas).source;
                const shader = PIXI.Shader.from({
                    gl: { vertex, fragment },
                    gpu: { vertex: { source, entryPoint: 'v' }, fragment: { source, entryPoint: 'f' } },
                    resources: { uPicture: picture, uSampler: picture.style, mine: { uGreen: { value: 0, type: 'f32' } } },
                });
                const positions = new PIXI.Buffer({
                    data: new Float32Array([0, 0, 40, 0, 40, 40, 0, 0, 40, 40, 0, 40]),
                    usage: PIXI.BufferUsage.VERTEX | PIXI.BufferUsage.COPY_DST,
                });
                const geometry = new PIXI.Geometry({ attributes: { aPosition: positions } });
                app.stage.addChild(new PIXI.Mesh({ geometry, shader }));
                app.render();
                context.fillStyle = '#0000ff';
                context.fillRect(0, 0, 4, 4);
                picture.update();
                shader.resources.mine.uniforms.uGreen = 1;
                for (let i = 0; i < 12; i += 2) (positions.data as Float32Array)[i]! += 100;
                positions.update();
                app.render();
            });
            expect(await pixel(120, 20)).toEqual([0, 255, 255]);
            expect(await pixel(20, 20)).not.toEqual([255, 0, 0]);
            await clear();
        });

        it('lets go of what it drew into', async () => {
            const counts = await page.evaluate(() => {
                const own = app.renderer as never as Record<'textures' | 'buffers', Map<number, unknown>>;
                const before = own.textures.size;
                const sprite = new PIXI.Sprite();
                app.stage.addChild(sprite);
                for (let i = 0; i < 30; i++) {
                    const drawing = new PIXI.Graphics().rect(0, 0, 20 + i, 20).fill(0x00ff00);
                    sprite.texture = app.renderer.generateTexture(drawing);
                    drawing.destroy();
                    app.render();
                    // Resized and gone while the frame that shows it may still be on its way.
                    (sprite.texture as Atmos.RenderTexture).resize(30, 30);
                    if (i < 29) sprite.texture.destroy(true);
                }
                app.stage.removeChildren();
                sprite.texture.destroy(true);
                PIXI.TexturePool.clear();
                app.render();
                return [before, own.textures.size];
            });
            expect(counts[1]).toBeLessThanOrEqual(counts[0]!);
        });

        it('plays a sound', async () => {
            const result = await page.evaluate(async () => {
                // Half a second of silence, as a WAV.
                const data = new DataView(new ArrayBuffer(44 + 22050));
                const words = (at: number, text: string): void =>
                    [...text].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
                words(0, 'RIFF');
                data.setUint32(4, 36 + 22050, true);
                words(8, 'WAVEfmt ');
                data.setUint32(16, 16, true);
                data.setUint16(20, 1, true);
                data.setUint16(22, 1, true);
                data.setUint32(24, 22050, true);
                data.setUint32(28, 44100, true);
                data.setUint16(32, 2, true);
                data.setUint16(34, 16, true);
                words(36, 'data');
                data.setUint32(40, 22050, true);
                const sound = await app.audio.loadSound(URL.createObjectURL(new Blob([data], { type: 'audio/wav' })));
                sound.play({ volume: 0.5 });
                const playing = sound.playing;
                sound.stop();
                return [playing, sound.playing];
            });
            expect(result).toEqual([true, false]);
        });

        it('runs on its ticker and can be thrown away and made again', async () => {
            const result = await page.evaluate(async () => {
                let frames = 0;
                // However long a frame takes without a graphics card.
                await new Promise<void>((done) => {
                    app.ticker.add(() => ++frames === 4 && done());
                    app.start();
                });
                app.destroy(true, true);
                const left = document.querySelectorAll('canvas').length;
                const again = new PIXI.Application();
                await again.init({
                    width: 100,
                    height: 100,
                    background: 0x123456,
                    autoStart: false,
                    preference: app.renderer.name,
                    engineUrl: '/engine/',
                });
                document.body.prepend(again.canvas);
                again.render();
                return { frames, left };
            });
            expect(result.frames).toBeGreaterThanOrEqual(4);
            expect(result.left).toBe(0);
            expect(await pixel(50, 50)).toEqual([0x12, 0x34, 0x56]);
        });

        it('had nothing to complain about', () => expect(problems).toEqual([]));
    });
}
