import { describe, expect, it } from 'vitest';
import { Container, Graphics, Sprite, Texture, TextureSource } from '../../src/index.js';
import { Matrix } from '../../src/maths/Matrix.js';
import { DisplayList } from '../../src/renderer/DisplayList.js';
import type { Renderer } from '../../src/renderer/Renderer.js';

// What the engine's StageDrawable reads (see stage_drawable.hpp).
const NAMES = { 1: 'quad', 2: 'geometry', 3: 'push', 4: 'pop' } as Record<number, string>;

interface Operation {
    name: string;
    blend?: number;
    color?: string;
    xy?: number[];
}

function read(root: Container): Operation[] {
    const renderer = {
        resolution: 1,
        _textureId: (source: TextureSource) => source.uid,
        _geometryId: () => 7,
    } as unknown as Renderer;
    const list = new DisplayList(renderer, new Matrix());
    root._render(list, new Matrix(), 0xffffff, 1, 'normal');
    const words = list.data;
    const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
    const out: Operation[] = [];
    for (let at = 0; at < words.length; ) {
        const operation: Operation = { name: NAMES[words[at]!] ?? `unknown ${words[at]}` };
        if (operation.name === 'quad') {
            operation.blend = words[at + 2];
            operation.color = words[at + 3]!.toString(16).padStart(8, '0');
            operation.xy = [...floats.subarray(at + 4, at + 12)];
            at += 20;
        } else if (operation.name === 'geometry') {
            operation.blend = words[at + 5];
            operation.color = words[at + 6]!.toString(16).padStart(8, '0');
            at += 13;
        } else if (operation.name === 'push') {
            const pieces = words[at + 2]!;
            at += 3;
            for (let i = 0; i < pieces; i++) at += 1 + words[at]! * 2;
        } else if (operation.name === 'pop') {
            at += 1;
        } else {
            throw new Error(operation.name);
        }
        out.push(operation);
    }
    return out;
}

const texture = new Texture({ source: new TextureSource({ width: 10, height: 10 }) });

describe('the display list', () => {
    it('hands colours on from parent to child', () => {
        const parent = new Container({ tint: 0xff8000, alpha: 0.5 });
        parent.addChild(new Sprite({ texture, tint: 0x80ff00, alpha: 0.5, x: 3 }));
        const [quad] = read(parent);
        // 0xAABBGGRR: a quarter as opaque, red halved, green halved.
        expect(quad!.color).toBe('3f008080');
        expect(quad!.xy).toEqual([3, 0, 13, 0, 13, 10, 3, 10]);
    });

    it('lets children take the blend mode of their parent', () => {
        const parent = new Container({ blendMode: 'add' });
        parent.addChild(new Sprite(texture), new Sprite({ texture, blendMode: 'multiply' }));
        expect(read(parent).map(({ blend }) => blend)).toEqual([6, 7]);
    });

    it('leaves out what cannot be seen', () => {
        const parent = new Container();
        parent.addChild(
            new Sprite({ texture, visible: false }),
            new Sprite({ texture, alpha: 0 }),
            new Sprite({ texture, renderable: false }),
            new Sprite({ texture }),
        );
        expect(read(parent)).toHaveLength(1);
    });

    it('wraps what is masked, and does not draw the mask', () => {
        const parent = new Container();
        const sprite = new Sprite(texture);
        const mask = new Graphics().rect(0, 0, 5, 5).fill(0xffffff);
        parent.addChild(sprite, mask);
        sprite.mask = mask;
        expect(read(parent).map(({ name }) => name)).toEqual(['push', 'quad', 'pop']);
        sprite.mask = null;
        expect(read(parent).map(({ name }) => name)).toEqual(['quad', 'geometry']);
    });

    it('grows for a large scene', () => {
        const parent = new Container();
        for (let i = 0; i < 3000; i++) parent.addChild(new Sprite({ texture, x: i }));
        const quads = read(parent);
        expect(quads).toHaveLength(3000);
        expect(quads[2999]!.xy![0]).toBe(2999);
    });
});
