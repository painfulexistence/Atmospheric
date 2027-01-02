import { EventEmitter } from 'eventemitter3';
import { uid } from '../utils.js';
import type { BindGroup } from './BindGroup.js';
import { GlProgram, type GlProgramOptions, GpuProgram, type GpuProgramOptions } from './programs.js';
import { type UniformData, UniformGroup } from './UniformGroup.js';

/**
 * What a shader is given, by the name it has there: groups of uniforms (or what
 * they are made from), texture sources, buffers and, for WGSL, the styles that
 * textures are read with.
 */
// biome-ignore lint/suspicious/noExplicitAny: each name holds something else.
export type ShaderResources = Record<string, any>;

export interface ShaderOptions {
    glProgram?: GlProgram;
    gpuProgram?: GpuProgram;
    resources?: ShaderResources;
    /** Instead of `resources`: what belongs to each `@group` of the WGSL program. */
    groups?: Record<number, BindGroup>;
    /** The names of what is in `groups`, for GLSL: by group, then by binding. */
    groupMap?: Record<number, Record<number, string>>;
    compatibleRenderers?: number;
}

export type ShaderFromOptions = Omit<ShaderOptions, 'glProgram' | 'gpuProgram'> & {
    gl?: GlProgramOptions;
    gpu?: GpuProgramOptions;
};

export function programsFrom({ gl, gpu }: { gl?: GlProgramOptions; gpu?: GpuProgramOptions }): {
    glProgram?: GlProgram;
    gpuProgram?: GpuProgram;
} {
    return { glProgram: gl && GlProgram.from(gl), gpuProgram: gpu && GpuProgram.from(gpu) };
}

/** A program and what to run it with. */
export class Shader extends EventEmitter {
    readonly uid = uid();
    glProgram?: GlProgram;
    gpuProgram?: GpuProgram;
    readonly resources: ShaderResources = {};
    destroyed = false;

    constructor({ glProgram, gpuProgram, resources = {}, groups, groupMap }: ShaderOptions = {}) {
        super();
        this.glProgram = glProgram;
        this.gpuProgram = gpuProgram;
        for (const [group, bindGroup] of Object.entries(groups ?? {})) {
            this.takeGroup(Number(group), bindGroup, groupMap?.[Number(group)]);
        }
        for (const [name, value] of Object.entries(resources)) {
            const isResource = value?.source || value?._resourceType || value?.isUniformGroup;
            this.resources[name] = isResource ? value : new UniformGroup(value as Record<string, UniformData>);
        }
    }

    /** What a bind group holds can be had from `resources` too, and replaced there. */
    private takeGroup(group: number, bindGroup: BindGroup, names: Record<number, string> = {}): void {
        const declared = this.gpuProgram?.bindings.filter((one) => one.group === group) ?? [];
        const bindings = [...Object.keys(bindGroup.resources), ...Object.keys(names)].map(Number);
        for (const binding of new Set([...bindings, ...declared.map((one) => one.binding)])) {
            const name =
                names[binding] ?? bindGroup._names[binding] ?? declared.find((one) => one.binding === binding)?.name;
            if (name === undefined) continue;
            Object.defineProperty(this.resources, name, {
                enumerable: true,
                get: () => bindGroup.getResource(binding),
                set: (value: unknown) => bindGroup.setResource(value, binding),
            });
        }
    }

    /** Resources are found by name, so there is nothing to register. */
    addResource(_name: string, _group: number, _binding: number): void {}

    destroy(_destroyPrograms = false): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.emit('destroy', this);
        this.removeAllListeners();
    }

    static from({ gl, gpu, ...options }: ShaderFromOptions): Shader {
        return new Shader({ ...options, ...programsFrom({ gl, gpu }) });
    }
}
