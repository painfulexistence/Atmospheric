import { describe, expect, it } from 'vitest';
import {
    BlurFilter,
    Buffer,
    BufferUsage,
    ColorMatrixFilter,
    Filter,
    Geometry,
    GlProgram,
    GpuProgram,
    Matrix,
    RenderTexture,
    Shader,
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
            @group(1) @binding(1)
            var uTexture: texture_2d<f32>;
            @vertex fn other(@location(5) aWrong: f32) -> @builtin(position) vec4f { return vec4f(); }
            @vertex fn main(in: In, @location(2) aLast: f32) -> @builtin(position) vec4f { return vec4f(); }`;
        const stage = { source, entryPoint: 'main' };
        const program = GpuProgram.from({ vertex: stage, fragment: stage });
        expect(program.bindings).toMatchObject([
            { group: 0, binding: 0, name: 'globalUniforms', kind: 'uniform' },
            { group: 1, binding: 2, name: 'uSampler', kind: 'sampler' },
            { group: 1, binding: 1, name: 'uTexture', kind: 'texture' },
        ]);
        expect(program.inputs).toEqual({
            aPosition: { location: 0, format: 'float32x2' },
            aCount: { location: 1, format: 'uint32x2' },
            aLast: { location: 2, format: 'float32' },
        });
        const gl = GlProgram.from({
            vertex: 'in vec2 aPosition;\nin highp vec3 aColor; in int aKind;\nout vec2 vUV;\nvoid main() {}',
            fragment: 'void main() {}',
        });
        expect(Object.values(gl.inputs).map(({ format }) => format)).toEqual(['float32x2', 'float32x3', 'sint32']);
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
