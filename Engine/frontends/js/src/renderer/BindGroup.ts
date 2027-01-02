import { EventEmitter } from 'eventemitter3';
import { uid } from '../utils.js';

/**
 * Resources of a WGSL shader that belong to one `@group`, by binding number or by the
 * names they have there: `new Shader({ gpuProgram, groups: { 2: bindGroup } })`.
 */
export class BindGroup extends EventEmitter {
    readonly uid = uid();
    readonly resources: Record<number, unknown> = {};
    /** The names, when it was made with them, by binding number. */
    readonly _names: string[] = [];

    constructor(resources: Record<string | number, unknown> = {}) {
        super();
        Object.entries(resources).forEach(([key, value], i) => {
            const isNumber = /^\d+$/.test(key);
            if (!isNumber) this._names[i] = key;
            this.resources[isNumber ? Number(key) : i] = value;
        });
    }

    private indexOf(at: number | string): number {
        return typeof at === 'string' ? this._names.indexOf(at) : at;
    }

    setResource(resource: unknown, at: number | string): void {
        this.resources[this.indexOf(at)] = resource;
    }
    getResource(at: number | string): unknown {
        return this.resources[this.indexOf(at)];
    }

    destroy(): void {
        for (const key of Object.keys(this.resources)) delete this.resources[Number(key)];
        this.removeAllListeners();
    }
}
