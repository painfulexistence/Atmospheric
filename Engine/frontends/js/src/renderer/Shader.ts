import { EventEmitter } from 'eventemitter3';
import { uid, warnOnce } from '../utils.js';
import { GlProgram, type GlProgramOptions, GpuProgram, type GpuProgramOptions } from './programs.js';
import { type UniformData, UniformGroup } from './UniformGroup.js';

/**
 * What a shader is given, by the name it has there: groups of uniforms (or what
 * they are made from), texture sources and, for WGSL, the styles they are read with.
 */
// biome-ignore lint/suspicious/noExplicitAny: each name holds something else.
export type ShaderResources = Record<string, any>;

export interface ShaderOptions {
    glProgram?: GlProgram;
    gpuProgram?: GpuProgram;
    resources?: ShaderResources;
    groups?: unknown;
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

    constructor({ glProgram, gpuProgram, resources = {}, groups }: ShaderOptions = {}) {
        super();
        this.glProgram = glProgram;
        this.gpuProgram = gpuProgram;
        if (groups) warnOnce('Shaders take `resources` by name; bind groups of your own are not supported.');
        for (const [name, value] of Object.entries(resources)) {
            const isResource = value?.source || value?._resourceType || value?.isUniformGroup;
            this.resources[name] = isResource ? value : new UniformGroup(value as Record<string, UniformData>);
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
