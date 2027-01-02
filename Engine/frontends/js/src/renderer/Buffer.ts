import { EventEmitter } from 'eventemitter3';
import { uid } from '../utils.js';

export type TypedArray =
    | Int8Array
    | Uint8Array
    | Uint8ClampedArray
    | Int16Array
    | Uint16Array
    | Int32Array
    | Uint32Array
    | Float32Array;

export enum BufferUsage {
    MAP_READ = 0x0001,
    MAP_WRITE = 0x0002,
    COPY_SRC = 0x0004,
    COPY_DST = 0x0008,
    INDEX = 0x0010,
    VERTEX = 0x0020,
    UNIFORM = 0x0040,
    STORAGE = 0x0080,
    INDIRECT = 0x0100,
    QUERY_RESOLVE = 0x0200,
    STATIC = 0x0400,
}

export interface BufferOptions {
    data?: TypedArray | number[];
    /** In bytes; taken from the data when left out. */
    size?: number;
    usage: number;
    label?: string;
    shrinkToFit?: boolean;
}

/** Part of a buffer, for a uniform block or a storage buffer of a shader. */
export class BufferResource extends EventEmitter {
    readonly uid = uid();
    readonly _resourceType = 'bufferResource';
    buffer: Buffer;
    /** In bytes. */
    readonly offset: number;
    readonly size: number;

    constructor({ buffer, offset = 0, size }: { buffer: Buffer; offset?: number; size?: number }) {
        super();
        this.buffer = buffer;
        this.offset = offset;
        this.size = size ?? buffer.data.byteLength - offset;
    }

    destroy(destroyBuffer = false): void {
        if (destroyBuffer) this.buffer.destroy();
        this.removeAllListeners();
    }
}

/** Numbers for the GPU. Call `update()` after changing them in place. */
export class Buffer extends EventEmitter {
    readonly uid = uid();
    readonly _resourceType = 'buffer';
    readonly usage: number;
    label?: string;
    destroyed = false;
    /** Goes up with every change, so a renderer knows when to upload again. */
    version = 0;

    private _data: TypedArray;

    constructor({ data, size, usage, label }: BufferOptions) {
        super();
        this.usage = usage;
        this.label = label;
        this._data = Array.isArray(data) ? new Float32Array(data) : (data ?? new Uint8Array(size ?? 0));
    }

    get data(): TypedArray {
        return this._data;
    }
    set data(value: TypedArray) {
        this._data = value;
        this.update();
    }

    get static(): boolean {
        return !!(this.usage & BufferUsage.STATIC);
    }

    update(_sizeInBytes?: number): void {
        this.version++;
        this.emit('update', this);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.emit('destroy', this);
        this.removeAllListeners();
    }
}
