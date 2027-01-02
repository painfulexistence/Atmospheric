import * as pixi from 'pixi.js';
import { describe, expect, it } from 'vitest';
import * as atmos from '../../src/index.js';

// Every expectation here is checked against PixiJS itself as well, so that it
// says what PixiJS does and not what we believe it does.
const ours = atmos as unknown as typeof pixi;

const round = (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value), (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : v));
const box = (b: { x: number; y: number; width: number; height: number }): unknown =>
    round([b.x, b.y, b.width, b.height]);

describe.each([
    ['PixiJS', pixi],
    ['the engine', ours],
])('%s', (_, lib) => {
    const { Container, Graphics, Matrix, Point, Rectangle, Sprite, Texture, Ticker, Color, TextureSource } = lib;
    const texture = (width: number, height: number): pixi.Texture =>
        new Texture({ source: new TextureSource({ width, height }) });

    it('takes a matrix apart and puts it together', () => {
        const matrix = new Matrix().scale(2, 3).rotate(0.5).translate(10, 20);
        const { a, b, c, d, tx, ty } = matrix;
        expect(round([a, b, c, d, tx, ty])).toEqual([1.755, 0.959, -1.438, 2.633, 10, 20]);
        expect(round(matrix.apply(new Point(1, 2)))).toMatchObject({ x: 8.879, y: 26.224 });
        expect(round(matrix.applyInverse(matrix.apply(new Point(1, 2))))).toMatchObject({ x: 1, y: 2 });
        const node = new Container();
        node.setFromMatrix(matrix);
        expect(round([node.x, node.y, node.scale.x, node.scale.y, node.rotation])).toEqual([10, 20, 2, 3, 0.5]);
    });

    it('converts between the spaces of a tree', () => {
        const root = new Container({ x: 100, y: 50, scale: 2 });
        const middle = new Container({ rotation: Math.PI / 2, position: { x: 10, y: 0 } });
        const leaf = new Container({ x: 5, y: 5, pivot: { x: 1, y: 2 } });
        root.addChild(middle);
        middle.addChild(leaf);
        expect(round(leaf.toGlobal(new Point(1, 1)))).toMatchObject({ x: 112, y: 60 });
        expect(round(leaf.toLocal(new Point(112, 60)))).toMatchObject({ x: 1, y: 1 });
        expect(round(root.toLocal(new Point(0, 0), leaf))).toMatchObject({ x: 7, y: 4 });
    });

    it('keeps children in order and tells about them', () => {
        const parent = new Container();
        const [a, b, c] = ['a', 'b', 'c'].map((label) => new Container({ label })) as pixi.Container[];
        const log: string[] = [];
        parent.on('childAdded', (child, _parent, index) => log.push(`+${child.label}${index}`));
        parent.on('childRemoved', (child, _parent, index) => log.push(`-${child.label}${index}`));
        c!.on('added', () => log.push('c added'));
        parent.addChild(a!, b!);
        parent.addChildAt(c!, 1);
        parent.swapChildren(a!, b!);
        parent.setChildIndex(b!, 2);
        expect(parent.children.map((child) => child.label)).toEqual(['c', 'a', 'b']);
        parent.removeChild(a!);
        expect(log).toEqual(['+a0', '+b1', '+c1', 'c added', '-a1']);
        expect(parent.getChildByLabel('b')).toBe(b);
        expect(() => parent.getChildIndex(a!)).toThrow();
        parent.sortableChildren = true;
        b!.zIndex = -1;
        parent.sortChildren();
        expect(parent.children.map((child) => child.label)).toEqual(['b', 'c']);
        expect(parent.removeChildren().length).toBe(2);
        expect(b!.parent).toBeNull();
    });

    it('measures what is in a container', () => {
        const parent = new Container({ x: 10, scale: 2 });
        const sprite = new Sprite({ texture: texture(20, 10), anchor: 0.5, x: 30, y: 40 });
        const hidden = new Sprite({ texture: texture(500, 500), visible: false });
        parent.addChild(sprite, hidden);
        expect(box(parent.getLocalBounds())).toEqual([20, 35, 20, 10]);
        expect(box(parent.getBounds())).toEqual([50, 70, 40, 20]);
        expect([parent.width, parent.height]).toEqual([40, 20]);
        parent.width = 80;
        expect(parent.scale.x).toBe(4);
        sprite.setSize(40, 40);
        expect([sprite.scale.x, sprite.scale.y, sprite.width]).toEqual([2, 4, 40]);
        sprite.texture = texture(10, 10);
        expect([sprite.width, sprite.height]).toEqual([20, 40]);
        sprite.width = 40;
        sprite.texture = texture(20, 10);
        expect([sprite.width, sprite.height]).toEqual([40, 40]);
    });

    it('measures and hits drawings', () => {
        const drawing = new Graphics()
            .rect(10, 10, 40, 20)
            .fill(0xff0000)
            .circle(100, 50, 20)
            .stroke({ width: 4, color: 0xffffff });
        expect(box(drawing.getLocalBounds())).toEqual([10, 10, 112, 62]);
        const hits = [
            [11, 11],
            [9, 11],
            [100, 50],
            [119, 50],
            [121, 50],
            [125, 50],
        ].map(([x, y]) => drawing.containsPoint({ x: x!, y: y! }));
        expect(hits).toEqual([true, false, false, true, true, false]);
        drawing.clear();
        expect(box(drawing.getLocalBounds())).toEqual([0, 0, 0, 0]);
        const ring = new Graphics().rect(0, 0, 50, 50).fill(0).rect(10, 10, 20, 20).cut();
        expect([ring.containsPoint({ x: 5, y: 5 }), ring.containsPoint({ x: 15, y: 15 })]).toEqual([true, false]);
    });

    it('reads colours however they are written', () => {
        const written = ['#f00', '#0f0', '#0000ff80', 0xffcc00, 'rgb(1, 2, 3)', [1, 0.5, 0]];
        expect(written.map((value) => new Color(value as pixi.ColorSource).toHex())).toEqual([
            '#ff0000',
            '#00ff00',
            '#0000ff',
            '#ffcc00',
            '#010203',
            '#ff7f00',
        ]);
        expect(round(new Color('#0000ff80').alpha)).toBe(0.502);
    });

    it('works with rectangles', () => {
        const a = new Rectangle(0, 0, 10, 10);
        const b = new Rectangle(5, 5, 10, 10);
        expect(a.intersects(b)).toBe(true);
        expect(box(a.clone().enlarge(b))).toEqual([0, 0, 15, 15]);
        expect(box(a.clone().fit(b))).toEqual([5, 5, 5, 5]);
        expect(box(a.clone().pad(2))).toEqual([-2, -2, 14, 14]);
        expect([a.contains(0, 0), a.contains(10, 10)]).toEqual([true, false]);
    });

    it('ticks by priority, at its speed and within its limits', () => {
        const ticker = new Ticker();
        const log: unknown[] = [];
        ticker.add(() => log.push('low'), undefined, lib.UPDATE_PRIORITY.LOW);
        ticker.add((t) => log.push(round(t.deltaMS), round(t.deltaTime)));
        ticker.addOnce(() => log.push('once'), undefined, lib.UPDATE_PRIORITY.HIGH);
        ticker.lastTime = 0;
        ticker.update(16);
        expect(log).toEqual(['once', 16, 0.96, 'low']);
        log.length = 0;
        ticker.speed = 0.5;
        ticker.update(1016);
        // A long pause counts as a tenth of a second.
        expect(log).toEqual([50, 3, 'low']);
        ticker.destroy();
    });

    it('cuts a spritesheet up', async () => {
        const sheet = new lib.Spritesheet(texture(128, 64), {
            frames: {
                walk1: {
                    frame: { x: 0, y: 0, w: 30, h: 20 },
                    trimmed: true,
                    spriteSourceSize: { x: 1, y: 6, w: 30, h: 20 },
                    sourceSize: { w: 32, h: 32 },
                    anchor: { x: 0.5, y: 1 },
                },
                walk2: {
                    frame: { x: 64, y: 0, w: 32, h: 16 },
                    rotated: true,
                    spriteSourceSize: { x: 0, y: 0, w: 32, h: 16 },
                    sourceSize: { w: 32, h: 16 },
                },
            },
            animations: { walk: ['walk1', 'walk2'] },
            meta: { scale: '1' },
        });
        await sheet.parse();
        const { walk1, walk2 } = sheet.textures as Record<string, pixi.Texture>;
        expect(box(walk1!.orig)).toEqual([0, 0, 32, 32]);
        expect(box(walk1!.trim!)).toEqual([1, 6, 30, 20]);
        expect(walk1!.defaultAnchor).toMatchObject({ x: 0.5, y: 1 });
        expect(box(walk2!.frame)).toEqual([64, 0, 16, 32]);
        expect(walk2!.rotate).toBe(2);
        expect(round(walk2!.uvs)).toMatchObject(
            round({ x0: 80 / 128, y0: 0, x1: 80 / 128, y1: 0.5, x2: 0.5, y2: 0.5, x3: 0.5, y3: 0 }) as object,
        );
        expect(sheet.animations.walk).toEqual([walk1, walk2]);
        expect(new Sprite(walk1).anchor.y).toBe(1);
    });

    it('destroys a tree', () => {
        const parent = new Container();
        const child = new Sprite(texture(4, 4));
        const kept = new Container();
        parent.addChild(child);
        let told = 0;
        child.on('destroyed', () => told++);
        parent.destroy({ children: true });
        expect([parent.destroyed, child.destroyed, told]).toEqual([true, true, 1]);
        const other = new Container();
        other.addChild(kept);
        other.destroy();
        expect([kept.destroyed, kept.parent]).toEqual([false, null]);
    });
});

// PixiJS reads the position of the last frame here, so without a frame only ours can be asked.
it('keeps a child where it is when it changes parents', () => {
    const root = new atmos.Container({ x: 100, y: 50, scale: 2 });
    const from = new atmos.Container({ rotation: 1, x: 10 });
    const to = new atmos.Container({ x: -30, rotation: -2 });
    const leaf = new atmos.Container({ x: 5, y: 5 });
    root.addChild(from, to);
    from.addChild(leaf);
    const before = leaf.toGlobal(new atmos.Point(3, 4));
    to.reparentChild(leaf);
    expect(leaf.parent).toBe(to);
    expect(round(leaf.toGlobal(new atmos.Point(3, 4)))).toEqual(round(before));
});

describe('paths', () => {
    const svg = [
        'M10 10 h 80 v 80 h -80 Z',
        'M10 80 C 40 10, 65 10, 95 80 S 150 150, 180 80',
        'M10 80 Q 52.5 10, 95 80 T 180 80',
        'M10 315 L 110 215 A 30 50 0 0 1 162.55 162.45 L 172.55 152.45 A 30 50 -45 0 1 215.1 109.9 L 315 10',
    ];
    it.each(svg)('reads %s as PixiJS does', (d) => {
        const bounds = (lib: typeof pixi): unknown =>
            box(new lib.Graphics().path(new lib.GraphicsPath(d)).fill(0).getLocalBounds());
        // Curves are cut into other numbers of pieces, so a fraction of a pixel may differ.
        const [theirs, mine] = [bounds(pixi), bounds(ours)] as [number[], number[]];
        mine.forEach((value, i) => expect(Math.abs(value - theirs[i]!)).toBeLessThan(0.5));
    });
});
