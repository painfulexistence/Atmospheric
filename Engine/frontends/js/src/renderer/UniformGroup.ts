import { EventEmitter } from 'eventemitter3';
import { uid } from '../utils.js';

/** How each type is made: numbers in all, numbers in a column, and bytes it is aligned to in WGSL. */
const TYPES = {
    f32: { size: 1, rows: 1, align: 4, isInteger: false },
    i32: { size: 1, rows: 1, align: 4, isInteger: true },
    u32: { size: 1, rows: 1, align: 4, isInteger: true },
    'vec2<f32>': { size: 2, rows: 2, align: 8, isInteger: false },
    'vec3<f32>': { size: 3, rows: 3, align: 16, isInteger: false },
    'vec4<f32>': { size: 4, rows: 4, align: 16, isInteger: false },
    'vec2<i32>': { size: 2, rows: 2, align: 8, isInteger: true },
    'vec3<i32>': { size: 3, rows: 3, align: 16, isInteger: true },
    'vec4<i32>': { size: 4, rows: 4, align: 16, isInteger: true },
    'vec2<u32>': { size: 2, rows: 2, align: 8, isInteger: true },
    'vec3<u32>': { size: 3, rows: 3, align: 16, isInteger: true },
    'vec4<u32>': { size: 4, rows: 4, align: 16, isInteger: true },
    'mat2x2<f32>': { size: 4, rows: 2, align: 8, isInteger: false },
    'mat3x3<f32>': { size: 9, rows: 3, align: 16, isInteger: false },
    'mat4x4<f32>': { size: 16, rows: 4, align: 16, isInteger: false },
};
export type UniformType = keyof typeof TYPES;

/** A number, a list of them, or an object with the parts of one: a point, a colour, a matrix, a rectangle. */
export type UniformValue = number | boolean | ArrayLike<number> | object;

export interface UniformData {
    value?: UniformValue;
    type: UniformType;
    /** The length, for an array. */
    size?: number;
    name?: string;
}

interface Parts {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    red?: number;
    green?: number;
    blue?: number;
    alpha?: number;
    a?: number;
    toArray?(transpose: boolean): ArrayLike<number>;
}

function toNumbers(value: UniformValue, type: UniformType): ArrayLike<number> {
    if (typeof value === 'number' || typeof value === 'boolean') return [Number(value)];
    if ('length' in value) return value;
    const { x, y, width, height, red, green, blue, alpha, a, toArray } = value as Parts;
    if (type === 'mat3x3<f32>' && a !== undefined) return toArray!.call(value, true);
    if (red !== undefined) return [red, green!, blue!, alpha!].slice(0, TYPES[type].size);
    if (width !== undefined) return [x!, y!, width, height!];
    return [x ?? 0, y ?? 0];
}

/** Values for a shader, under the names it knows them by. They are read anew for every draw. */
export class UniformGroup extends EventEmitter {
    readonly uid = uid();
    readonly isUniformGroup = true;
    readonly _resourceType = 'uniformGroup';
    // biome-ignore lint/suspicious/noExplicitAny: what a uniform holds is up to its type.
    readonly uniforms: Record<string, any> = {};
    readonly uniformStructures: Record<string, UniformData>;
    /** GLSL: these are the members of a uniform block, which has the name of this resource. */
    readonly ubo: boolean;

    constructor(structures: Record<string, UniformData>, options: { ubo?: boolean; isStatic?: boolean } = {}) {
        super();
        this.ubo = options.ubo ?? false;
        this.uniformStructures = structures;
        for (const [name, data] of Object.entries(structures)) {
            const type = TYPES[data.type];
            if (!type) {
                const known = Object.keys(TYPES).join(', ');
                throw new Error(`Uniform type ${data.type} is not supported. Supported uniform types are: ${known}`);
            }
            data.name = name;
            data.size ??= 1;
            data.value ??=
                type.size * data.size === 1 ? 0 : new (type.isInteger ? Int32Array : Float32Array)(type.size * data.size);
            this.uniforms[name] = data.value;
        }
    }

    /** Not needed: changes are seen without it. */
    update(): void {}

    /** The bytes of a WGSL struct with these members, in this order, or of a GLSL block (std140). */
    _toBlock(isStd140 = false): Uint32Array {
        const words: number[] = [];
        for (const [name, { type, size = 1 }] of Object.entries(this.uniformStructures)) {
            const { size: count, rows, align, isInteger } = TYPES[type];
            // In a block, every element of an array and every column begins a row of four.
            const isInRows = isStd140 && (size > 1 || count > rows);
            while ((words.length * 4) % (isInRows ? 16 : align)) words.push(0);
            const numbers = toNumbers(this.uniforms[name], type);
            // Columns of three, and the elements of an array of them, are padded to four.
            const step = isInRows || (rows === 3 && (count > 3 || size > 1)) ? 4 : rows;
            for (let i = 0; i < count * size; i += rows) {
                for (let k = 0; k < step; k++) words.push(k < rows ? toWord(numbers[i + k] ?? 0, isInteger) : 0);
            }
        }
        while (words.length % 4) words.push(0);
        return new Uint32Array(words);
    }

    /** One of the values, as the numbers it is made of. */
    _numbersOf(name: string): ArrayLike<number> | undefined {
        const data = this.uniformStructures[name];
        return data && toNumbers(this.uniforms[name], data.type);
    }
}

const floatOf = new Float32Array(1);
const wordOf = new Uint32Array(floatOf.buffer);

/** The 32 bits a number is stored as. */
export function toWord(value: number, isInteger: boolean): number {
    if (isInteger) return value >>> 0;
    floatOf[0] = value;
    return wordOf[0]!;
}
