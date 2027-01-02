import { uid, warnOnce } from '../utils.js';
import type { VertexFormat } from './Geometry.js';

/** A vertex input: where it goes (WGSL only; OpenGL says so after compiling) and what it is made of. */
export interface ShaderInput {
    location: number;
    format: VertexFormat;
}

const withoutComments = (source: string): string => source.replace(/\/\/.*/g, '').replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');

/** The plainest format for a type of either language. */
function formatOf(type: string): VertexFormat {
    const size = /[234]/.exec(type.replace(/32|16/g, ''))?.[0];
    const isSigned = /^(int|ivec|i32|vec\d(i|<i32>))/.test(type);
    const isUnsigned = /^(uint|uvec|u32|vec\d(u|<u32>))/.test(type);
    const base = isSigned ? 'sint32' : isUnsigned ? 'uint32' : 'float32';
    return (size ? `${base}x${size}` : base) as VertexFormat;
}

// ── GLSL ──────────────────────────────────────────────────────────────────

export interface GlProgramOptions {
    vertex: string;
    fragment: string;
    name?: string;
    preferredVertexPrecision?: string;
    preferredFragmentPrecision?: string;
}

const VERSION = '#version 300 es';

// The names of GLSL ES 3.00 in a shader that does not ask for it.
const OLD_VERTEX = '#define in attribute\n#define out varying\n';
const OLD_FRAGMENT = '#define in varying\n#define finalColor gl_FragColor\n#define texture texture2D\n';

/** A vertex and a fragment shader in GLSL, for the WebGL build of the engine. */
export class GlProgram {
    readonly uid = uid();
    readonly vertex: string;
    readonly fragment: string;
    private static readonly cache = new Map<string, GlProgram>();
    private _inputs?: Record<string, ShaderInput>;

    constructor({ vertex, fragment, name = 'pixi-program', ...options }: GlProgramOptions) {
        const isNew = fragment.includes(VERSION);
        const prepare = (source: string, kind: string, precision: string, old: string): string => {
            let text = source;
            if (isNew) text = text.replaceAll(VERSION, '').trim();
            else text = old + text.replace('out vec4 finalColor;', '');
            if (!/^\s*precision\s+\w+\s+float\s*;/m.test(text)) text = `precision ${precision} float;\n${text}`;
            if (!text.includes('#define SHADER_NAME')) {
                text = `#define SHADER_NAME ${name.replace(/\s+/g, '-')}-${kind}\n${text}`;
            }
            return isNew ? `${VERSION}\n${text}` : text;
        };
        this.vertex = prepare(vertex, 'vertex', options.preferredVertexPrecision ?? 'highp', OLD_VERTEX);
        this.fragment = prepare(fragment, 'fragment', options.preferredFragmentPrecision ?? 'mediump', OLD_FRAGMENT);
    }

    get inputs(): Record<string, ShaderInput> {
        const declaration = /(?:^|[;{}\n)])\s*(?:in|attribute)\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*(?=;)/g;
        this._inputs ??= Object.fromEntries(
            [...withoutComments(this.vertex).matchAll(declaration)].map(([, type, name]) => [
                name!,
                { location: -1, format: formatOf(type!) },
            ]),
        );
        return this._inputs;
    }

    destroy(): void {}

    static from(options: GlProgramOptions): GlProgram {
        const key = `${options.vertex}:${options.fragment}`;
        let program = GlProgram.cache.get(key);
        if (!program) GlProgram.cache.set(key, (program = new GlProgram(options)));
        return program;
    }
}

// ── WGSL ──────────────────────────────────────────────────────────────────

export interface GpuProgramStage {
    source: string;
    entryPoint?: string;
}

export interface GpuProgramOptions {
    vertex?: GpuProgramStage;
    fragment?: GpuProgramStage;
    name?: string;
    layout?: unknown;
    gpuLayout?: unknown;
}

/** Something a WGSL shader has declared with @group and @binding. */
export interface GpuBinding {
    group: number;
    binding: number;
    name: string;
    kind: 'uniform' | 'texture' | 'sampler' | 'storage';
}

function findBindings(source: string): GpuBinding[] {
    const out: GpuBinding[] = [];
    // The two attributes may come in either order.
    const declaration = /((?:@(?:group|binding)\(\s*\d+\s*\)\s*){2})var(?:<([^>]+)>)?\s*(\w+)\s*:\s*([^;]+);/g;
    for (const [, where, space, name, type] of withoutComments(source).matchAll(declaration)) {
        const at = (what: string): number => Number(new RegExp(`@${what}\\(\\s*(\\d+)`).exec(where!)![1]);
        let kind: GpuBinding['kind'];
        if (space?.trim() === 'uniform') kind = 'uniform';
        else if (/^storage(\s*,\s*read)?$/.test(space?.trim() ?? '')) kind = 'storage';
        else if (type!.trim() === 'sampler') kind = 'sampler';
        else if (type!.trim().startsWith('texture_2d<f32')) kind = 'texture';
        else {
            warnOnce(`A shader on the stage cannot use ${space ? `var<${space}>` : type}: "${name}" stays empty.`);
            continue;
        }
        out.push({ group: at('group'), binding: at('binding'), name: name!, kind });
    }
    return out;
}

function findInputs({ source, entryPoint }: Required<GpuProgramStage>): Record<string, ShaderInput> {
    const text = withoutComments(source);
    const start = text.indexOf(`fn ${entryPoint}(`);
    const end = text.indexOf('->', start);
    if (start < 0 || end < 0) return {};
    const read = (part: string): Record<string, ShaderInput> =>
        Object.fromEntries(
            [...part.matchAll(/@location\(\s*(\d+)\s*\)\s*(\w+)\s*:\s*([\w<>]+)/g)].map(([, at, name, type]) => [
                name!,
                { location: Number(at), format: formatOf(type!) },
            ]),
        );
    // Given one by one, as the fields of a struct, or both.
    const parameters = text.slice(start, end);
    const structs = [...parameters.matchAll(/:\s*(\w+)/g)].map(
        ([, type]) => new RegExp(`struct\\s+${type}\\s*\\{([^}]+)\\}`).exec(text)?.[1] ?? '',
    );
    return read([...structs, parameters].join('\n'));
}

/** A vertex and a fragment shader in WGSL, for the WebGPU build of the engine. */
export class GpuProgram {
    readonly uid = uid();
    readonly vertex: Required<GpuProgramStage>;
    readonly fragment: Required<GpuProgramStage>;
    private static readonly cache = new Map<string, GpuProgram>();
    private _bindings?: GpuBinding[];
    private _inputs?: Record<string, ShaderInput>;

    constructor({ vertex, fragment }: GpuProgramOptions) {
        if (!vertex || !fragment) throw new Error('A shader on the stage needs a vertex and a fragment part');
        this.vertex = { entryPoint: 'main', ...vertex };
        this.fragment = { entryPoint: 'main', ...fragment };
    }

    get bindings(): GpuBinding[] {
        if (this._bindings) return this._bindings;
        const found = findBindings(this.vertex.source);
        if (this.fragment.source !== this.vertex.source) {
            for (const other of findBindings(this.fragment.source)) {
                if (!found.some((b) => b.group === other.group && b.binding === other.binding)) found.push(other);
            }
        }
        this._bindings = found;
        return found;
    }

    get inputs(): Record<string, ShaderInput> {
        this._inputs ??= findInputs(this.vertex);
        return this._inputs;
    }

    destroy(): void {}

    static from(options: GpuProgramOptions): GpuProgram {
        const part = (stage?: GpuProgramStage): string => `${stage?.source}:${stage?.entryPoint}`;
        const key = `${part(options.vertex)}:${part(options.fragment)}`;
        let program = GpuProgram.cache.get(key);
        if (!program) GpuProgram.cache.set(key, (program = new GpuProgram(options)));
        return program;
    }
}
