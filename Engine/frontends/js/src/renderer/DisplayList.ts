import { swapRedBlue } from '../Color.js';
import { Matrix } from '../maths/Matrix.js';
import type { BlendMode, Container } from '../scene/Container.js';
import type { TextureSource } from '../textures/TextureSource.js';
import type { Texture, UVs } from '../textures/Texture.js';
import { warnOnce } from '../utils.js';
import type { Geometry } from './Geometry.js';
import type { Renderer } from './Renderer.js';
import type { Shader } from './Shader.js';
import type { State } from './State.js';
import type { StageGeometry } from './StageGeometry.js';
import { type Given, encodeShader } from './encodeShader.js';

// Keep the operations in step with stage_drawable.hpp.
const QUAD = 1;
const GEOMETRY = 2;
const MASK_PUSH = 3;
const MASK_POP = 4;
const TARGET_PUSH = 5;
const TARGET_POP = 6;
const SHADER = 7;
const COPY = 8;
const BRANCH = 9;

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
    erase: 8,
    min: 9,
    max: 10,
};

export function blendModeId(mode: BlendMode): number {
    const id = BLEND_MODES[mode];
    if (id !== undefined) return id;
    warnOnce(`Blend mode "${mode}" is drawn as "normal".`);
    return 5;
}


/** What is being drawn on: the canvas, or a texture. */
export interface ListTarget {
    /** null for the canvas */
    source: TextureSource | null;
    /** The rectangle that fills it, in the coordinates of the list. */
    x: number;
    y: number;
    width: number;
    height: number;
    /** Of the part in use. */
    pixelWidth: number;
    pixelHeight: number;
    /** How much of the list's coordinates one point of the scene takes. */
    scale: number;
    /** Whether edges drawn on it are smooth. */
    antialias: boolean;
    /** What the scene as a whole is drawn on: this, or the one a filter's texture is for. */
    root: ListTarget;
}

/** One frame of the 2D scene, back to front, in the form the engine reads. */
export class DisplayList {
    private words = new Uint32Array(1 << 14);
    private floats = new Float32Array(this.words.buffer);
    length = 0;
    target!: ListTarget;
    private readonly outer: ListTarget[] = [];

    constructor(readonly renderer: Renderer) {
        this.begin(1, 1, 1);
    }

    get data(): Uint32Array {
        return this.words.subarray(0, this.length);
    }

    /** Starts over, for a canvas of this size. */
    begin(width: number, height: number, scale: number): void {
        this.length = 0;
        this.outer.length = 0;
        const size = { x: 0, y: 0, width, height, pixelWidth: width, pixelHeight: height };
        this.target = { source: null, ...size, scale, antialias: this.renderer.antialias } as ListTarget;
        this.target.root = this.target;
    }

    /** Until popTarget, draws into a texture. With `clear`, all of it is filled with that colour first. */
    pushTarget(target: Omit<ListTarget, 'root'>, root: ListTarget | null, clear: ArrayLike<number> | null): void {
        this.outer.push(this.target);
        this.target = target as ListTarget;
        this.target.root = root ?? this.target;
        const id = this.renderer._targetId(target.source!);
        let i = this.reserve(13);
        const { words, floats } = this;
        words[i++] = TARGET_PUSH;
        words[i++] = id;
        words[i++] = target.pixelWidth;
        words[i++] = target.pixelHeight;
        words[i++] = clear ? 1 : 0;
        for (let k = 0; k < 4; k++) floats[i++] = clear?.[k] ?? 0;
        floats[i++] = target.x;
        floats[i++] = target.y;
        floats[i++] = target.width;
        floats[i++] = target.height;
    }

    popTarget(): void {
        this.target = this.outer.pop()!;
        this.words[this.reserve(1)] = TARGET_POP;
    }

    /** Draws a scene of its own on a texture, whose top left is at (x, y). `draw` gets where points go. */
    drawInto(texture: Texture, x: number, y: number, clear: ArrayLike<number> | null, draw: (world: Matrix) => void): void {
        const { source } = texture;
        const { pixelWidth, pixelHeight, resolution: scale, antialias } = source;
        const area = { x: x * scale, y: y * scale, width: pixelWidth, height: pixelHeight };
        this.pushTarget({ source, ...area, pixelWidth, pixelHeight, scale, antialias }, null, clear);
        draw(new Matrix(scale, 0, 0, scale, 0, 0));
        this.popTarget();
    }

    /** Takes a part of what is being drawn on, in pixels from its top left, as it is now. */
    copyTarget(into: TextureSource, x: number, y: number, width: number, height: number): void {
        const id = this.renderer._targetId(into);
        let i = this.reserve(6);
        const { words } = this;
        words[i++] = COPY;
        words[i++] = id;
        words[i++] = x;
        words[i++] = y;
        words[i++] = width;
        words[i++] = height;
    }

    /**
     * Triangles drawn by a shader. What it is given besides its own resources may
     * depend on the target, so it is asked for when that is known.
     */
    shader(
        shader: Shader,
        geometry: Geometry,
        blend: BlendMode,
        given: (target: ListTarget) => Given,
        state?: State,
    ): void {
        const encoded = encodeShader(this.renderer, shader, geometry, blendModeId(blend), given(this.target), state);
        if (!encoded) return;
        const at = this.reserve(1 + encoded.length);
        this.words[at] = SHADER;
        this.words.set(encoded, at + 1);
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

    /** The children of a container that the engine has ready (SceneLink): a run of them between two drawn apart. */
    branch(root: number, run: number, world: Matrix, tint: number, alpha: number): void {
        const { source, x, y, width, height } = this.target;
        // OpenGL draws the first row of a texture at the bottom.
        const up = source && this.renderer.name === 'webgl' ? 1 : -1;
        const scaleX = 2 / width;
        const scaleY = (2 * up) / height;
        let i = this.reserve(14);
        const { words, floats } = this;
        words[i++] = BRANCH;
        words[i++] = root;
        words[i++] = run;
        words[i++] = packColor(tint, alpha);
        floats[i++] = scaleX;
        floats[i++] = scaleY;
        floats[i++] = -1 - x * scaleX;
        floats[i++] = -up - y * scaleY;
        floats[i++] = world.a;
        floats[i++] = world.b;
        floats[i++] = world.c;
        floats[i++] = world.d;
        floats[i++] = world.tx;
        floats[i++] = world.ty;
    }

    /** Some of the triangles of a geometry. */
    geometry(
        geometry: StageGeometry,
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

    /** Until popMask, only what lies under `mask` (or outside it) is drawn. `world` is the mask's. */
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
        words[i++] = MASK_PUSH;
        words[i++] = inverse ? 1 : 0;
        words[i++] = pieces.length;
        for (const piece of pieces) {
            words[i++] = piece.length / 2;
            for (const value of piece) floats[i++] = value;
        }
    }

    popMask(): void {
        this.words[this.reserve(1)] = MASK_POP;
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
