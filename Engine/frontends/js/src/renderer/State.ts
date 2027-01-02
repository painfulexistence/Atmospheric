import type { BlendMode } from '../scene/Container.js';

export type CullMode = 'none' | 'front' | 'back';

/** CanvasDrawFlags in canvas_shader.hpp. */
const TEST_DEPTH = 1;
const WRITE_DEPTH = 2;
const CULL_BACK = 4;
const CLOCKWISE_FRONT = 8;

/**
 * How triangles meet what is there. By itself a mesh is drawn over what came before
 * it and from both sides; with `depthTest`, what is nearer wins (the z its shader
 * gives), and with `culling` or `cullMode`, one side is left out.
 */
export class State {
    /** Whether any state has ever asked for depth. */
    static _usesDepth = false;

    blend = true;
    /** With `depthTest`: whether others are tested against what this draws. */
    depthMask = true;
    culling = false;
    /** Which way round the front of a triangle goes. */
    clockwiseFrontFace = false;
    /** Moves the depth by this many of its smallest steps, for what lies on a surface. */
    polygonOffset = 0;
    private _blendMode: BlendMode = 'normal';
    private _depthTest = false;

    get blendMode(): BlendMode {
        return this._blendMode;
    }
    set blendMode(value: BlendMode) {
        this.blend = value !== 'none';
        this._blendMode = value;
    }

    get depthTest(): boolean {
        return this._depthTest;
    }
    set depthTest(value: boolean) {
        this._depthTest = value;
        if (value) State._usesDepth = true;
    }

    /** The side that is left out. */
    get cullMode(): CullMode {
        if (!this.culling) return 'none';
        return this.clockwiseFrontFace ? 'front' : 'back';
    }
    set cullMode(value: CullMode) {
        this.culling = value !== 'none';
        if (this.culling) this.clockwiseFrontFace = value === 'front';
    }

    /** False when the engine has to be told more than the blend mode. */
    get _isPlain(): boolean {
        return !this._depthTest && !this.culling;
    }
    get _flags(): number {
        let flags = 0;
        if (this._depthTest) flags |= this.depthMask ? TEST_DEPTH | WRITE_DEPTH : TEST_DEPTH;
        if (this.culling) flags |= this.clockwiseFrontFace ? CULL_BACK | CLOCKWISE_FRONT : CULL_BACK;
        return flags;
    }

    get _depthBias(): number {
        return Math.round(this.polygonOffset);
    }

    static for2d(): State {
        const state = new State();
        state.depthMask = false;
        return state;
    }
}
