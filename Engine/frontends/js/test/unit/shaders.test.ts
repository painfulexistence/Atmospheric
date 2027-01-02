import { describe, expect, it } from 'vitest';
import {
    BindGroup,
    BlurFilter,
    Buffer,
    BufferResource,
    BufferUsage,
    ColorMatrixFilter,
    Filter,
    Geometry,
    GlProgram,
    GpuProgram,
    Matrix,
    RenderTexture,
    Shader,
    State,
    TexturePool,
    UniformGroup,
} from '../../src/index.js';

const floats = (words: Uint32Array): number[] => [...new Float32Array(words.slice().buffer)];

describe('uniforms', () => {
    it('lie in a block where WGSL looks for them', () => {
        const group = new UniformGroup({
            uA: { value: 1, type: 'f32' },
            uB: { value: [2, 3, 4], type: 'vec3<f32>' }, // starts at 16
            uC: { value: 5, type: 'f32' }, // and leaves room for this
            uD: { value: new Matrix(1, 2, 3, 4, 5, 6), type: 'mat3x3<f32>' }, // three times four
            uE: { value: [7, 8], type: 'vec2<f32>' },
            uF: { value: new Float32Array([1, 2, 3, 4, 5, 6]), type: 'vec3<f32>', size: 2 },
        });
        expect(floats(group._toBlock())).toEqual(
            // biome-ignore format: sixteen bytes on each line.
            [
                1, 0, 0, 0,
                2, 3, 4, 5,
                1, 2, 0, 0,
                3, 4, 0, 0,
                5, 6, 1, 0,
                7, 8, 0, 0,
                1, 2, 3, 0,
                4, 5, 6, 0,
            ],
        );
    });

    it('lie in a block where GLSL looks for them', () => {
        const group = new UniformGroup(
            {
                uA: { value: 1, type: 'f32' },
                uB: { value: [2, 3], type: 'vec2<f32>' },
                uC: { value: [4, 5, 6], type: 'vec3<f32>' },
                uD: { value: 7, type: 'f32' },
                uE: { value: 8, type: 'f32' },
                uF: { value: new Float32Array([1, 2, 3, 4]), type: 'mat2x2<f32>' },
                uG: { value: new Float32Array([5, 6]), type: 'f32', size: 2 },
                uH: { value: 9, type: 'f32' },
            },
            { ubo: true },
        );
        expect(group.ubo).toBe(true);
        expect(floats(group._toBlock(true))).toEqual(
            // biome-ignore format: sixteen bytes on each line.
            [
                1, 0, 2, 3,
                4, 5, 6, 7,
                8, 0, 0, 0,
                1, 2, 0, 0,
                3, 4, 0, 0,
                5, 0, 0, 0,
                6, 0, 0, 0,
                9, 0, 0, 0,
            ],
        );
    });

    it('are whole numbers when they say so', () => {
        const group = new UniformGroup({ uCount: { value: -3, type: 'i32' }, uMany: { value: 4, type: 'u32' } });
        expect([...new Int32Array(group._toBlock().slice().buffer)].slice(0, 2)).toEqual([-3, 4]);
    });
});

describe('programs', () => {
    it('are the same one for the same source', () => {
        const options = { vertex: 'in vec2 aPosition;\nvoid main() {}', fragment: 'void main() {}' };
        expect(GlProgram.from(options)).toBe(GlProgram.from({ ...options }));
        expect(GlProgram.from({ ...options, fragment: 'void main() { }' })).not.toBe(GlProgram.from(options));
    });

    it('tell what they need', () => {
        const source = `
            // @group(3) @binding(9) var<uniform> notThis: f32;
            struct In { @location(0) aPosition: vec2<f32>, @builtin(vertex_index) i: u32, @location(1) aCount: vec2u }
            @group(0) @binding(0) var<uniform> globalUniforms: Globals;
            @group(1) @binding(2) var uSampler: sampler;
            @group(1) @binding(3) var<storage, read> many: array<vec4<f32>>;
            @group(1) @binding(4) var<storage> more: array<f32>;
            @group(1) @binding(1)
            var uTexture: texture_2d<f32>;
            @vertex fn other(@location(5) aWrong: f32) -> @builtin(position) vec4f { return vec4f(); }
            @vertex fn main(in: In, @location(2) aLast: f32) -> @builtin(position) vec4f { return vec4f(); }`;
        const stage = { source, entryPoint: 'main' };
        const program = GpuProgram.from({ vertex: stage, fragment: stage });
        expect(program.bindings).toMatchObject([
            { group: 0, binding: 0, name: 'globalUniforms', kind: 'uniform' },
            { group: 1, binding: 2, name: 'uSampler', kind: 'sampler' },
            { group: 1, binding: 3, name: 'many', kind: 'storage' },
            { group: 1, binding: 4, name: 'more', kind: 'storage' },
            { group: 1, binding: 1, name: 'uTexture', kind: 'texture' },
        ]);
        expect(program.inputs).toEqual({
            aPosition: { location: 0, format: 'float32x2' },
            aCount: { location: 1, format: 'uint32x2' },
            aLast: { location: 2, format: 'float32' },
        });
        const gl = GlProgram.from({
            vertex: `in vec2 aPosition; // in vec2 aNotThis;
                /* in vec2 aNorThis;
                */ in highp vec3 aColor; in int aKind;
                out vec2 vUV;
                void main() {} /* in vec2 aNorThat;`,
            fragment: 'void main() {}',
        });
        expect(Object.values(gl.inputs).map(({ format }) => format)).toEqual(['float32x2', 'float32x3', 'sint32']);
    });
});

describe('shaders', () => {
    const buffer = new Buffer({ data: new Float32Array(8), usage: BufferUsage.STORAGE });
    const look = new UniformGroup({ uA: { value: 1, type: 'f32' } });

    it('take resources in groups, by number or by name', () => {
        const source = `@group(2) @binding(0) var<uniform> look: Look;
            @group(2) @binding(1) var<storage, read> many: array<f32>;`;
        const gpuProgram = GpuProgram.from({ vertex: { source }, fragment: { source } });
        for (const group of [new BindGroup({ 0: look, 1: buffer }), new BindGroup({ look, many: buffer })]) {
            const { resources } = new Shader({ gpuProgram, groups: { 2: group } });
            expect(Object.keys(resources)).toEqual(['look', 'many']);
            expect(resources.many).toBe(buffer);
            const part = new BufferResource({ buffer, offset: 16 });
            expect(part.size).toBe(16);
            group.setResource(part, 1);
            expect(resources.many).toBe(part);
            resources.many = buffer;
            expect(group.getResource(1)).toBe(buffer);
        }
        const named = new Shader({ groups: { 1: new BindGroup({ 0: look }) }, groupMap: { 1: { 0: 'mine' } } });
        expect(named.resources.mine).toBe(look);
    });

    it('tell the engine about depth and sides', () => {
        const state = State.for2d();
        expect([state._isPlain, state._flags]).toEqual([true, 0]);
        state.depthTest = true;
        expect(state._flags).toBe(1);
        state.depthMask = true;
        state.cullMode = 'front';
        expect([state._isPlain, state._flags]).toEqual([false, 1 | 2 | 4 | 8]);
        state.clockwiseFrontFace = false;
        expect(state.cullMode).toBe('back');
        state.cullMode = 'none';
        expect([state.culling, new State().depthMask]).toEqual([false, true]);
    });
});

describe('geometry', () => {
    it('counts its corners and its steps through a buffer', () => {
        const buffer = new Buffer({ data: new Float32Array(30), usage: BufferUsage.VERTEX });
        const geometry = new Geometry({
            attributes: {
                aPosition: { buffer, format: 'float32x2', stride: 20, offset: 0 },
                aColor: { buffer, format: 'float32x3', stride: 20, offset: 8 },
                aTight: { buffer: new Float32Array(18), format: 'float32x3' },
            },
        });
        expect(geometry.vertexCount).toBe(6);
        expect(geometry._strideOf(geometry.attributes.aColor!)).toBe(20);
        expect(geometry._strideOf(geometry.attributes.aTight!)).toBe(12);
        expect(geometry.getBuffer('aPosition')).toBe(buffer);
    });
});

describe('filters', () => {
    it('make room for what spreads out', () => {
        const blur = new BlurFilter({ strengthX: 3, strengthY: 10 });
        expect(blur.padding).toBe(20);
        expect(() => blur.strength).toThrow();
        blur.repeatEdgePixels = true;
        expect(blur.padding).toBe(0);
        expect(new Filter({ padding: 4 }).padding).toBe(4);
        expect(new Filter()).toBeInstanceOf(Shader);
    });

    it('put one change of colour on top of another', () => {
        const filter = new ColorMatrixFilter();
        filter.brightness(2);
        filter.negative(true);
        expect([...(filter.matrix as number[])].slice(0, 5)).toEqual([-2, 0, 0, 1, 0]);
        filter.reset();
        expect([...(filter.matrix as number[])].slice(0, 5)).toEqual([1, 0, 0, 0, 0]);
    });
});

describe('textures to draw into', () => {
    it('are used again', () => {
        const first = TexturePool.getOptimalTexture({ width: 100, height: 30, resolution: 2 });
        expect([first.width, first.height, first.source.pixelWidth, first.source.pixelHeight]).toEqual([100, 30, 256, 64]);
        expect(TexturePool.getSameSizeTexture(first)).not.toBe(first);
        TexturePool.returnTexture(first);
        TexturePool.returnTexture(first);
        const again = TexturePool.getOptimalTexture(200, 40);
        expect(again).toBe(first);
        expect([again.width, again.source.width, again.source.resolution]).toEqual([200, 256, 1]);
        expect(TexturePool.getOptimalTexture(200, 40)).not.toBe(first);
    });

    it('change size', () => {
        const texture = RenderTexture.create({ width: 10, height: 20, resolution: 2 });
        texture.resize(30, 40);
        expect([texture.width, texture.height, texture.source.pixelWidth]).toEqual([30, 40, 60]);
    });
});
