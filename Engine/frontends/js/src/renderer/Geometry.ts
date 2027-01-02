import { EventEmitter } from 'eventemitter3';
import { Bounds } from '../maths/Bounds.js';
import { uid } from '../utils.js';
import { Buffer, BufferUsage, type TypedArray } from './Buffer.js';
import { StageGeometry } from './StageGeometry.js';

export type Topology = 'triangle-list' | 'triangle-strip' | 'line-list' | 'line-strip' | 'point-list';

/**
 * The formats the engine has, in the order of CanvasAttributeFormat
 * (canvas_shader.hpp), with their sizes in bytes.
 */
const FORMATS = {
    float32: 4,
    float32x2: 8,
    float32x3: 12,
    float32x4: 16,
    sint32: 4,
    sint32x2: 8,
    sint32x3: 12,
    sint32x4: 16,
    uint32: 4,
    uint32x2: 8,
    uint32x3: 12,
    uint32x4: 16,
    unorm8x4: 4,
    snorm8x4: 4,
    uint8x4: 4,
    unorm16x2: 4,
    unorm16x4: 8,
    float16x2: 4,
    float16x4: 8,
};
export type VertexFormat = keyof typeof FORMATS;
const FORMAT_IDS = Object.keys(FORMATS);

export function formatId(format: VertexFormat): number {
    const id = FORMAT_IDS.indexOf(format);
    if (id < 0) throw new Error(`The engine has no vertex format ${format}`);
    return id;
}

export interface Attribute {
    buffer: Buffer;
    /** Taken from the shader when left out. */
    format?: VertexFormat;
    /** From one vertex to the next, in bytes. Left out, the buffer holds nothing else. */
    stride?: number;
    offset?: number;
    /** One value for each instance instead of each vertex. */
    instance?: boolean;
    size?: number;
}

export type AttributeOption =
    | Buffer
    | TypedArray
    | number[]
    | (Omit<Attribute, 'buffer'> & { buffer: Buffer | TypedArray | number[] });

export interface GeometryOptions {
    attributes?: Record<string, AttributeOption>;
    indexBuffer?: Buffer | TypedArray | number[];
    topology?: Topology;
    instanceCount?: number;
    indexCount?: number;
}

function toBuffer(data: Buffer | TypedArray | number[], isIndex: boolean): Buffer {
    if (data instanceof Buffer) return data;
    return new Buffer({
        data: isIndex && Array.isArray(data) ? new Uint32Array(data) : data,
        usage: (isIndex ? BufferUsage.INDEX : BufferUsage.VERTEX) | BufferUsage.COPY_DST,
    });
}

/** Corners and what a shader is told about each of them. */
export class Geometry extends EventEmitter {
    readonly uid = uid();
    topology: Topology;
    attributes: Record<string, Attribute> = {};
    buffers: Buffer[] = [];
    indexBuffer?: Buffer;
    instanceCount: number;
    /** How many indices (or vertices) to draw; 0 is all of them. */
    indexCount: number;
    destroyed = false;

    private readonly _bounds = new Bounds();
    private isBoundsDirty = true;
    private stage: { geometry: StageGeometry; versions: string } | null = null;

    constructor({ attributes, indexBuffer, topology, instanceCount, indexCount }: GeometryOptions = {}) {
        super();
        this.topology = topology ?? 'triangle-list';
        this.instanceCount = instanceCount ?? 1;
        this.indexCount = indexCount ?? 0;
        for (const [name, attribute] of Object.entries(attributes ?? {})) this.addAttribute(name, attribute);
        if (indexBuffer) this.addIndex(indexBuffer);
    }

    private onBufferUpdate(): void {
        this.isBoundsDirty = true;
        this.emit('update', this);
    }

    private watch(buffer: Buffer): void {
        if (this.buffers.includes(buffer)) return;
        this.buffers.push(buffer);
        buffer.on('update', this.onBufferUpdate, this);
    }

    addAttribute(name: string, option: AttributeOption): void {
        const isBare = option instanceof Buffer || Array.isArray(option) || ArrayBuffer.isView(option);
        const attribute = (isBare ? { buffer: option } : option) as Attribute;
        attribute.buffer = toBuffer(attribute.buffer, false);
        this.attributes[name] = attribute;
        this.watch(attribute.buffer);
        this.isBoundsDirty = true;
    }

    addIndex(indices: Buffer | TypedArray | number[]): void {
        this.indexBuffer = toBuffer(indices, true);
        this.watch(this.indexBuffer);
    }

    getAttribute(name: string): Attribute {
        return this.attributes[name]!;
    }
    getBuffer(name: string): Buffer {
        return this.getAttribute(name).buffer;
    }
    getIndex(): Buffer {
        return this.indexBuffer!;
    }

    /** From one vertex to the next, in bytes: everything known to be in the buffer, side by side. */
    _strideOf(attribute: Attribute): number {
        if (attribute.stride !== undefined) return attribute.stride;
        let stride = 0;
        for (const other of Object.values(this.attributes)) {
            if (other.buffer === attribute.buffer) stride += FORMATS[other.format ?? 'float32x2'];
        }
        return stride;
    }

    get vertexCount(): number {
        const attribute = Object.values(this.attributes).find(({ instance }) => !instance);
        return attribute ? Math.floor(attribute.buffer.data.byteLength / this._strideOf(attribute)) : 0;
    }
    getSize(): number {
        return this.vertexCount;
    }

    /** The values of a two-part attribute, one after the other. */
    private readPairs(name: string): Float32Array {
        const attribute = this.attributes[name];
        if (!attribute) return new Float32Array(this.vertexCount * 2);
        const { data } = attribute.buffer;
        const stride = this._strideOf(attribute);
        if (stride === 8 && !attribute.offset && data instanceof Float32Array) return data;
        const view = new Float32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
        const out = new Float32Array(Math.floor(data.byteLength / stride) * 2);
        for (let i = 0, at = (attribute.offset ?? 0) / 4; i < out.length; i += 2, at += stride / 4) {
            out[i] = view[at]!;
            out[i + 1] = view[at + 1]!;
        }
        return out;
    }

    /** The box around `aPosition`. */
    get bounds(): Bounds {
        if (this.isBoundsDirty) {
            this.isBoundsDirty = false;
            const positions = this.attributes.aPosition ? this.readPairs('aPosition') : new Float32Array();
            this._bounds.clear().addVertexData(positions, 0, positions.length);
        }
        return this._bounds;
    }

    /** The triangles of `aPosition` and `aUV`, for drawing without a shader of one's own. */
    _toStage(): StageGeometry {
        const versions = this.buffers.map(({ uid, version }) => `${uid}:${version}`).join();
        if (this.stage?.versions === versions) return this.stage.geometry;
        const geometry = this.stage?.geometry ?? new StageGeometry();
        this.stage = { geometry, versions };
        geometry.positions = this.readPairs('aPosition');
        geometry.uvs = this.readPairs('aUV');
        geometry.indices = this.listTriangles();
        geometry.update();
        return geometry;
    }

    private listTriangles(): Uint32Array {
        const data = this.indexBuffer?.data;
        const order = data ? Uint32Array.from(data) : Uint32Array.from({ length: this.vertexCount }, (_, i) => i);
        if (this.topology === 'triangle-list') return order;
        if (this.topology !== 'triangle-strip') return new Uint32Array();
        const out: number[] = [];
        for (let i = 2; i < order.length; i++) out.push(order[i - 2]!, order[i - 1]!, order[i]!);
        return new Uint32Array(out);
    }

    /** Call after changing the arrays in place; `getBuffer(name).update()` does it for one of them. */
    update(): void {
        for (const buffer of this.buffers) buffer.update();
    }

    destroy(destroyBuffers = false): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.emit('destroy', this);
        for (const buffer of this.buffers) {
            buffer.off('update', this.onBufferUpdate, this);
            if (destroyBuffers) buffer.destroy();
        }
        this.stage?.geometry.destroy();
        this.removeAllListeners();
    }
}
