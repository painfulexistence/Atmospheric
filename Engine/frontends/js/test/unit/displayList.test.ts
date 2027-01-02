import { describe, expect, it } from 'vitest';
import {
    AlphaFilter,
    BlurFilter,
    Container,
    FilterSystem,
    Graphics,
    Mesh,
    MeshGeometry,
    Rectangle,
    Shader,
    Sprite,
    Texture,
    TextureSource,
} from '../../src/index.js';
import { Matrix } from '../../src/maths/Matrix.js';
import { DisplayList } from '../../src/renderer/DisplayList.js';
import type { Renderer } from '../../src/renderer/Renderer.js';

// What the engine's StageDrawable reads (see stage_drawable.hpp).
const NAMES = { 1: 'quad', 2: 'geometry', 3: 'push', 4: 'pop', 5: 'target', 6: 'end', 7: 'shader', 8: 'copy', 9: 'branch' } as Record<number, string>;

interface Operation {
    name: string;
    blend?: number;
    color?: string;
    xy?: number[];
    size?: number[];
    run?: number;
}

function read(root: Container): Operation[] {
    const renderer = {
        name: 'webgl',
        antialias: false,
        resolution: 1,
        _textureId: (source: TextureSource) => source.uid,
        _targetId: (source: TextureSource) => source.uid,
        _geometryId: () => 7,
        _scene: { prepare: () => {} },
        _bufferId: () => 8,
        _compiled: () => ({ id: 9, uniforms: [], bindings: [], inputs: { aPosition: { location: 0 } } }),
    } as unknown as Renderer;
    Object.assign(renderer, { filter: new FilterSystem(renderer) });
    const list = new DisplayList(renderer);
    list.begin(480, 320, 1);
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
        } else if (operation.name === 'pop' || operation.name === 'end') {
            at += 1;
        } else if (operation.name === 'target') {
            operation.size = [...words.subarray(at + 2, at + 4)];
            operation.xy = [...floats.subarray(at + 9, at + 13)];
            at += 13;
        } else if (operation.name === 'shader') {
            operation.blend = words[at + 2];
            at += 12 + words[at + 11]! * 6;
            at += 1 + words[at]!;
        } else if (operation.name === 'branch') {
            operation.run = words[at + 2];
            operation.color = words[at + 3]!.toString(16).padStart(8, '0');
            operation.xy = [...floats.subarray(at + 12, at + 14)];
            at += 14;
        } else if (operation.name === 'copy') {
            operation.xy = [...words.subarray(at + 2, at + 4)];
            operation.size = [...words.subarray(at + 4, at + 6)];
            at += 6;
        } else {
            throw new Error(operation.name);
        }
        out.push(operation);
    }
    return out;
}

const texture = new Texture({ source: new TextureSource({ width: 10, height: 10 }) });

describe('the display list', () => {
    it('leaves the children to the engine, with where and how they are shown', () => {
        const parent = new Container({ tint: 0xff8000, alpha: 0.5, x: 4, y: 5 });
        for (let i = 0; i < 3000; i++) parent.addChild(new Sprite({ texture, x: i }));
        expect(read(parent)).toEqual([{ name: 'branch', run: 0, color: '7f0080ff', xy: [4, 5] }]);
    });

    it('draws what needs more than that in between', () => {
        const parent = new Container();
        const inner = new Container();
        const filtered = new Sprite({ texture, filters: new AlphaFilter() });
        inner.addChild(new Sprite(texture), filtered);
        parent.addChild(new Sprite(texture), inner, new Sprite(texture), new Sprite(texture));
        const runs = (): string[] => read(parent).map(({ name, run }) => (name === 'branch' ? `run ${run}` : name));
        // The sprite, all of the inner container, and the two sprites that are left.
        expect(runs()).toEqual(['run 0', 'run 0', 'target', 'quad', 'end', 'shader', 'run 1']);
        filtered.filters = [];
        expect(runs()).toEqual(['run 0']);
        filtered.filters = [new AlphaFilter()];
        inner.removeChild(filtered);
        expect(runs()).toEqual(['run 0']);
    });

    it('hands colours on from parent to child', () => {
        const parent = new Container({ tint: 0xff8000, alpha: 0.5 });
        parent.addChild(new Mesh({ geometry: new MeshGeometry(), texture, tint: 0x80ff00, alpha: 0.5 }));
        // 0xAABBGGRR: a quarter as opaque, red halved, green halved.
        expect(read(parent)[0]!.color).toBe('3f008080');
    });

    it('lets children take the blend mode of their parent', () => {
        const parent = new Container({ blendMode: 'add' });
        const mesh = (): Mesh => new Mesh({ geometry: new MeshGeometry(), texture });
        parent.addChild(mesh(), Object.assign(mesh(), { blendMode: 'multiply' }));
        expect(read(parent).map(({ blend }) => blend)).toEqual([6, 7]);
    });

    it('leaves out what cannot be seen', () => {
        const parent = new Container();
        const mesh = (options: object): Mesh => Object.assign(new Mesh({ geometry: new MeshGeometry(), texture }), options);
        parent.addChild(mesh({ visible: false }), mesh({ alpha: 0 }), mesh({ renderable: false }), mesh({}));
        expect(read(parent)).toHaveLength(1);
    });

    it('wraps what is masked, and does not draw the mask', () => {
        const parent = new Container();
        const sprite = new Sprite(texture);
        const mask = new Graphics().rect(0, 0, 5, 5).fill(0xffffff);
        parent.addChild(sprite, mask);
        sprite.mask = mask;
        expect(read(parent).map(({ name }) => name)).toEqual(['push', 'quad', 'pop', 'branch']);
        sprite.mask = null;
        expect(read(parent).map(({ name }) => name)).toEqual(['branch']);
    });

    it('draws what is filtered apart, as large as it has to be', () => {
        const sprite = new Sprite({ texture, x: 100.5, y: 315, blendMode: 'add' });
        sprite.filters = [new AlphaFilter({ padding: 3 }), new AlphaFilter({ blendMode: 'multiply' })];
        const operations = read(sprite);
        expect(operations.map(({ name }) => name)).toEqual(['target', 'quad', 'end', 'target', 'shader', 'end', 'shader']);
        // Whole pixels, no more than the canvas shows, and then the padding.
        expect(operations[0]).toMatchObject({ size: [17, 11], xy: [97, 312, 17, 11] });
        expect(operations[6]!.blend).toBe(7);
        sprite.filters[0]!.enabled = false;
        expect(read(sprite).map(({ name }) => name)).toEqual(['target', 'quad', 'end', 'shader']);
        sprite.x = 1000;
        expect(read(sprite).map(({ name }) => name)).toEqual(['quad']);
    });

    it('copies what is behind for a blend mode that needs it', () => {
        const parent = new Container({ blendMode: 'overlay' });
        parent.addChild(new Sprite({ texture, x: 20, y: 30 }), new Sprite({ texture, x: -4, y: 0 }));
        const operations = read(parent);
        const each = ['target', 'quad', 'end', 'copy', 'shader'];
        expect(operations.map(({ name }) => name)).toEqual([...each, ...each]);
        expect(operations[1]!.blend).toBe(5);
        expect(operations[3]).toMatchObject({ xy: [20, 30], size: [10, 10] });
        expect(operations[8]).toMatchObject({ xy: [0, 0], size: [6, 10] });
        // Inside a filter, what is behind is what the filter is given.
        parent.filters = [new AlphaFilter()];
        const inner = read(parent);
        expect(inner.map(({ name }) => name)).toEqual(['target', ...each, ...each, 'end', 'shader']);
        expect(inner[4]!.xy).toEqual([20, 30]);
        parent.blendMode = 'unheard-of';
        expect(read(parent).map(({ name }) => name)).toEqual(['target', 'branch', 'end', 'shader']);
    });

    it('draws the shaders of meshes under a mask like anything else', () => {
        const parent = new Container();
        const mask = new Graphics().rect(0, 0, 5, 5).fill(0xffffff);
        const meshes = [0, 1].map(() => new Mesh({ geometry: new MeshGeometry(), texture }));
        parent.addChild(...meshes, mask);
        parent.mask = mask;
        const names = (): string[] => read(parent).map(({ name }) => name);
        expect(names()).toEqual(['push', 'geometry', 'geometry', 'branch', 'pop']);
        const shader = Shader.from({ gl: { vertex: 'in vec2 aPosition;', fragment: '' } });
        for (const mesh of meshes) mesh.shader = shader;
        expect(names()).toEqual(['push', 'shader', 'shader', 'branch', 'pop']);
    });

    it('needs a shader to show part of a texture on a mesh, or to repeat it', () => {
        const names = (shown: Texture): string[] =>
            read(new Mesh({ geometry: new MeshGeometry(), texture: shown })).map(({ name }) => name);
        expect(names(texture)).toEqual(['geometry']);
        expect(names(new Texture({ source: texture.source, frame: new Rectangle(0, 0, 5, 5) }))).toEqual(['shader']);
        const source = new TextureSource({ width: 10, height: 10, addressMode: 'repeat' });
        expect(names(new Texture({ source }))).toEqual(['shader']);
    });

    it('cuts the picture of a filter, and not what goes into it', () => {
        const parent = new Container();
        const sprite = new Sprite({ texture, filters: new AlphaFilter() });
        const mask = new Graphics().rect(0, 0, 5, 5).fill(0xffffff);
        parent.addChild(sprite, mask);
        sprite.mask = mask;
        expect(read(parent).map(({ name }) => name)).toEqual(
            ['push', 'target', 'quad', 'end', 'shader', 'pop', 'branch'],
        );
    });

    it('takes a sprite as a mask for a picture, and a plain one for a shape', () => {
        const parent = new Container();
        const sprite = new Sprite(texture);
        const mask = new Sprite(new Texture({ source: new TextureSource({ width: 10, height: 10 }) }));
        parent.addChild(sprite, mask);
        sprite.mask = mask;
        expect(read(parent).map(({ name }) => name)).toEqual(['target', 'quad', 'end', 'shader', 'branch']);
        mask.texture = Texture.WHITE;
        expect(read(parent).map(({ name }) => name)).toEqual(['push', 'quad', 'pop', 'branch']);
    });

    it('draws a cached branch once', () => {
        const parent = new Container();
        parent.addChild(new Sprite(texture), new Sprite({ texture, x: 5, filters: new BlurFilter({ strength: 0 }) }));
        parent.cacheAsTexture(true);
        expect(read(parent)[0]).toMatchObject({ name: 'target', size: [15, 10] });
        expect(read(parent).map(({ name }) => name)).toEqual(['quad']);
        parent.updateCacheTexture();
        expect(read(parent).length).toBeGreaterThan(1);
        parent.cacheAsTexture(false);
        expect(parent.isCachedAsTexture).toBe(false);
    });

    it('grows for a large scene', () => {
        const parent = new Container();
        for (let i = 0; i < 3000; i++) parent.addChild(new Mesh({ geometry: new MeshGeometry(), texture }));
        expect(read(parent)).toHaveLength(3000);
    });
});
