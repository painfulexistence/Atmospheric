import { swapRedBlue } from '../Color.js';
import type { Matrix } from '../maths/Matrix.js';
import type { BlendMode, Container } from '../scene/Container.js';
import type { TextureSource } from '../textures/TextureSource.js';
import type { UVs } from '../textures/Texture.js';
import { warnOnce } from '../utils.js';
import type { Geometry } from './Geometry.js';
import type { Renderer } from './Renderer.js';

// Keep the operations in step with stage_drawable.hpp.
const QUAD = 1;
const GEOMETRY = 2;
const CLIP_PUSH = 3;
const CLIP_POP = 4;

/** The engine's BlendMode (batch_renderer_2d.hpp), for colours multiplied by alpha. */
const BLEND_MODES: Record<string, number> = {
    inherit: 5,
    normal: 5,
    'normal-npm': 5,
    add: 6,
    'add-npm': 6,
    multiply: 7,
    screen: 4,
    'screen-npm': 4,
    none: 0,
};

function blendModeId(mode: BlendMode): number {
    const id = BLEND_MODES[mode];
    if (id !== undefined) return id;
    warnOnce(`Blend mode "${mode}" is drawn as "normal".`);
    return 5;
}

/** One frame of the 2D scene, back to front, in the form the engine reads. */
export class DisplayList {
    private words = new Uint32Array(1 << 14);
    private floats = new Float32Array(this.words.buffer);
    length = 0;

    constructor(
        readonly renderer: Renderer,
        /** From the stage to the pixels of the canvas. */
        readonly base: Matrix,
    ) {}

    get data(): Uint32Array {
        return this.words.subarray(0, this.length);
    }

    clear(): void {
        this.length = 0;
    }

    private reserve(count: number): number {
        const at = this.length;
        this.length += count;
        if (this.length > this.words.length) {
            const grown = new Uint32Array(Math.max(this.words.length * 2, this.length));
            grown.set(this.words.subarray(0, at));
            this.words = grown;
            this.floats = new Float32Array(grown.buffer);
        }
        return at;
    }

    /**
     * A rectangle from (x0, y0) to (x1, y1) before `world`. `tint` is 0xRRGGBB. No
     * source means plain white.
     */
    quad(
        source: TextureSource | null,
        world: Matrix,
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        uvs: UVs,
        tint: number,
        alpha: number,
        blend: BlendMode,
        roundPixels = false,
    ): void {
        const texture = source ? this.renderer._textureId(source) : 0;
        if (texture === undefined) return;
        const { a, b, c, d, tx, ty } = world;
        let i = this.reserve(20);
        const { words, floats } = this;
        words[i++] = QUAD;
        words[i++] = texture;
        words[i++] = blendModeId(blend);
        words[i++] = packColor(tint, alpha);
        const first = i;
        floats[i++] = a * x0 + c * y0 + tx;
        floats[i++] = b * x0 + d * y0 + ty;
        floats[i++] = a * x1 + c * y0 + tx;
        floats[i++] = b * x1 + d * y0 + ty;
        floats[i++] = a * x1 + c * y1 + tx;
        floats[i++] = b * x1 + d * y1 + ty;
        floats[i++] = a * x0 + c * y1 + tx;
        floats[i++] = b * x0 + d * y1 + ty;
        if (roundPixels) for (let j = first; j < i; j++) floats[j] = Math.round(floats[j]!);
        floats[i++] = uvs.x0;
        floats[i++] = uvs.y0;
        floats[i++] = uvs.x1;
        floats[i++] = uvs.y1;
        floats[i++] = uvs.x2;
        floats[i++] = uvs.y2;
        floats[i++] = uvs.x3;
        floats[i++] = uvs.y3;
    }

    /** Some of the triangles of a geometry. */
    geometry(
        geometry: Geometry,
        firstIndex: number,
        indexCount: number,
        source: TextureSource | null,
        world: Matrix,
        tint: number,
        alpha: number,
        blend: BlendMode,
    ): void {
        if (indexCount === 0) return;
        const texture = source ? this.renderer._textureId(source) : 0;
        if (texture === undefined) return;
        const id = this.renderer._geometryId(geometry);
        let i = this.reserve(13);
        const { words, floats } = this;
        words[i++] = GEOMETRY;
        words[i++] = id;
        words[i++] = firstIndex;
        words[i++] = indexCount;
        words[i++] = texture;
        words[i++] = blendModeId(blend);
        words[i++] = packColor(tint, alpha);
        floats[i++] = world.a;
        floats[i++] = world.b;
        floats[i++] = world.c;
        floats[i++] = world.d;
        floats[i++] = world.tx;
        floats[i++] = world.ty;
    }

    /** pushMask with one convex polygon, already in canvas pixels. */
    pushClip(points: number[]): void {
        this.pushPieces([points], false);
    }

    /** Until popMask, only what lies under `mask` (or outside it) is drawn. */
    pushMask(mask: Container, world: Matrix, inverse: boolean): void {
        const pieces: number[][] = [];
        collectMaskPieces(mask, world, pieces);
        this.pushPieces(pieces, inverse);
    }

    private pushPieces(pieces: number[][], inverse: boolean): void {
        let size = 3;
        for (const piece of pieces) size += 1 + piece.length;
        let i = this.reserve(size);
        const { words, floats } = this;
        words[i++] = CLIP_PUSH;
        words[i++] = inverse ? 1 : 0;
        words[i++] = pieces.length;
        for (const piece of pieces) {
            words[i++] = piece.length / 2;
            for (const value of piece) floats[i++] = value;
        }
    }

    popMask(): void {
        this.words[this.reserve(1)] = CLIP_POP;
    }
}

/** 0xAABBGGRR, not multiplied. */
function packColor(tint: number, alpha: number): number {
    return (((Math.min(alpha, 1) * 255) << 24) | swapRedBlue(tint)) >>> 0;
}

/** What a container can be masked by: convex polygons in its own space. */
export interface MaskShape {
    maskPieces(): number[][];
}

function collectMaskPieces(container: Container, world: Matrix, out: number[][]): void {
    const { a, b, c, d, tx, ty } = world;
    const own = (container as unknown as Partial<MaskShape>).maskPieces?.() ?? [];
    for (const piece of own) {
        const points = new Array<number>(piece.length);
        for (let i = 0; i < piece.length; i += 2) {
            const x = piece[i]!;
            const y = piece[i + 1]!;
            points[i] = a * x + c * y + tx;
            points[i + 1] = b * x + d * y + ty;
        }
        out.push(points);
    }
    for (const child of container.children) {
        if (child.visible) collectMaskPieces(child, child.localTransform.clone().prepend(world), out);
    }
}
