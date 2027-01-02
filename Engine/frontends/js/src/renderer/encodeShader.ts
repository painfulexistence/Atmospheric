import { TextureSource } from '../textures/TextureSource.js';
import { TextureStyle } from '../textures/TextureStyle.js';
import { warnOnce } from '../utils.js';
import { Buffer, BufferResource } from './Buffer.js';
import { type Attribute, type Geometry, formatId } from './Geometry.js';
import type { Renderer } from './Renderer.js';
import type { Shader } from './Shader.js';
import type { State } from './State.js';
import { UniformGroup, toWord } from './UniformGroup.js';
import type { GpuBinding } from './programs.js';

// PrimitiveTopology in buffer.hpp.
const TOPOLOGIES = ['triangle-list', 'triangle-strip', 'line-list', 'line-strip', 'point-list'];

/** CanvasShaderSlot::Kind. */
const VALUE = 0;
const BLOCK = 1;
const TEXTURE = 2;
const SAMPLER = 3;
const STORAGE = 4;

/** What a shader needs, in the order the engine wants it in. */
export interface CompiledShader {
    id: number;
    /** WebGL: the uniforms in use. `type` counts as CanvasValueType does. */
    uniforms: { kind: number; name: string; type: number; count: number }[];
    /** WebGPU */
    bindings: GpuBinding[];
    inputs: Record<string, { location: number }>;
}

/** What a shader is given besides its own resources: where to draw, and with which pictures. */
export interface Given {
    uniforms: UniformGroup[];
    textures?: Record<string, TextureSource | undefined>;
    /** WebGPU: what belongs at this place, when it is not one of the shader's own resources. */
    find(binding: GpuBinding): unknown;
}

const WORDS = [1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 4, 9, 16];
const isIntegerType = (type: number): boolean => type >= 4 && type < 12;

const KINDS = { uniform: BLOCK, texture: TEXTURE, sampler: SAMPLER, storage: STORAGE };

export function compileShader(renderer: Renderer, shader: Shader): CompiledShader | null {
    const { engine } = renderer;
    if (renderer.name === 'webgpu') {
        const program = shader.gpuProgram;
        if (!program) return null;
        const { vertex, fragment, bindings, inputs } = program;
        const slots = bindings.flatMap(({ group, binding, kind }) => [KINDS[kind], group, binding]);
        const id = engine.createShader(vertex.source, vertex.entryPoint, fragment.source, fragment.entryPoint, slots);
        return { id, uniforms: [], bindings, inputs };
    }
    const program = shader.glProgram;
    if (!program) return null;
    const id = engine.createShader(program.vertex, '', program.fragment, '', []);
    if (!id) return null;
    const { slots, attributes } = engine.describeShader(id);
    const inputs = Object.fromEntries(Object.entries(attributes).map(([name, location]) => [name, { location }]));
    return { id, uniforms: slots, bindings: [], inputs };
}

const sourceOf = (value: unknown): TextureSource | undefined => {
    const source = (value as { source?: unknown } | undefined)?.source;
    return source instanceof TextureSource ? source : undefined;
};
const styleOf = (value: unknown): TextureStyle | undefined =>
    value instanceof TextureStyle ? value : sourceOf(value)?.style;

/** A uniform block as the GPU wants it, or undefined when `value` is none. */
function blockOf(value: unknown, isStd140: boolean): Uint32Array | undefined {
    if (value instanceof UniformGroup) return value._toBlock(isStd140);
    const buffer = value instanceof BufferResource ? value.buffer : value;
    if (!(buffer instanceof Buffer)) return undefined;
    const { offset, size } = value instanceof BufferResource ? value : { offset: 0, size: buffer.data.byteLength };
    return new Uint32Array(buffer.data.buffer, buffer.data.byteOffset + offset, size >> 2);
}

function encodeUniforms(renderer: Renderer, shader: Shader, compiled: CompiledShader, given: Given): number[] | null {
    const out: number[] = [];
    const groups = [...given.uniforms];
    for (const value of Object.values(shader.resources)) if (value instanceof UniformGroup) groups.push(value);

    for (const { kind, name, type, count } of compiled.uniforms) {
        if (kind === VALUE) {
            const length = WORDS[type]! * count;
            const numbers = groups.find((group) => name in group.uniformStructures)?._numbersOf(name) ?? [];
            for (let i = 0; i < length; i++) out.push(toWord(numbers[i] ?? 0, isIntegerType(type)));
            continue;
        }
        if (kind === BLOCK) {
            const block = blockOf(shader.resources[name], true);
            if (!block) {
                warnOnce(`A shader was not drawn: it has nothing for the uniform block "${name}".`);
                return null;
            }
            out.push(block.byteLength);
            for (const word of block) out.push(word);
            continue;
        }
        const source = given.textures?.[name] ?? sourceOf(shader.resources[name]);
        if (!source) warnOnce(`A shader has no texture for "${name}".`);
        out.push((source && renderer._textureId(source)) ?? 0, source?.style._sampling ?? 0);
    }
    return out;
}

function encodeBindings(renderer: Renderer, shader: Shader, compiled: CompiledShader, given: Given): number[] | null {
    const out: number[] = [];
    for (const binding of compiled.bindings) {
        const value = given.find(binding) ?? shader.resources[binding.name];
        if (binding.kind === 'sampler') {
            out.push(styleOf(value)?._sampling ?? 0);
        } else if (binding.kind === 'texture') {
            const source = sourceOf(value);
            if (!source) warnOnce(`A shader has no texture for "${binding.name}".`);
            out.push((source && renderer._textureId(source)) ?? 0);
        } else if (binding.kind === 'storage') {
            const buffer = value instanceof BufferResource ? value.buffer : value;
            if (!(buffer instanceof Buffer)) {
                warnOnce(`A shader was not drawn: it has no buffer for "${binding.name}".`);
                return null;
            }
            const part = value instanceof BufferResource ? value : { offset: 0, size: buffer.data.byteLength };
            out.push(renderer._bufferId(buffer, false), part.offset, part.size);
        } else {
            const block = blockOf(value, false);
            if (!block) {
                warnOnce(`A shader was not drawn: it has no uniforms for "${binding.name}".`);
                return null;
            }
            out.push(block.byteLength);
            for (const word of block) out.push(word);
        }
    }
    return out;
}

function encodeAttributes(renderer: Renderer, shader: Shader, compiled: CompiledShader, geometry: Geometry): number[] | null {
    const isWebGPU = renderer.name === 'webgpu';
    const formats = (isWebGPU ? shader.gpuProgram : shader.glProgram)!.inputs;
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
        attribute.format ??= formats[name]?.format ?? 'float32x2';
    }
    const out: number[] = [];
    for (const [name, { location }] of Object.entries(compiled.inputs)) {
        const attribute: Attribute | undefined = geometry.attributes[name];
        if (!attribute) {
            warnOnce(`A geometry lacks the attribute "${name}" that its shader reads.`);
            if (isWebGPU) return null;
            continue;
        }
        out.push(
            location,
            renderer._bufferId(attribute.buffer, false),
            formatId(attribute.format!),
            geometry._strideOf(attribute),
            attribute.offset ?? 0,
            attribute.instance ? 1 : 0,
        );
    }
    return out;
}

/** The words of a Shader operation (stage_drawable.hpp) after its code, or null when it cannot be drawn. */
export function encodeShader(
    renderer: Renderer,
    shader: Shader,
    geometry: Geometry,
    blend: number,
    given: Given,
    state?: State,
): number[] | null {
    const compiled = renderer._compiled(shader);
    if (!compiled) return null;
    const attributes = encodeAttributes(renderer, shader, compiled, geometry);
    const values =
        renderer.name === 'webgpu'
            ? encodeBindings(renderer, shader, compiled, given)
            : encodeUniforms(renderer, shader, compiled, given);
    if (!attributes || !values) return null;

    const index = geometry.indexBuffer;
    const count = geometry.indexCount || (index ? index.data.length : geometry.vertexCount);
    return [
        compiled.id,
        blend,
        state?._flags ?? 0,
        state?._depthBias ?? 0,
        Math.max(0, TOPOLOGIES.indexOf(geometry.topology)),
        index ? renderer._bufferId(index, true) : 0,
        index && index.data.BYTES_PER_ELEMENT === 2 ? 0 : 1,
        0,
        count,
        geometry.instanceCount,
        attributes.length / 6,
        ...attributes,
        values.length,
        ...values,
    ];
}
