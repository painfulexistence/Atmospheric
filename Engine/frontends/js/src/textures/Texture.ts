import { EventEmitter } from 'eventemitter3';
import { Cache } from '../assets/Cache.js';
import type { PointData } from '../maths/Point.js';
import { Rectangle } from '../maths/shapes.js';
import { writeFrame } from '../scene/nodes.js';
import { uid } from '../utils.js';
import { BufferImageSource, type TextureResource, TextureSource, type TextureSourceOptions } from './TextureSource.js';

export interface TextureBorders {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** Where the corners are in the source, 0 to 1: top left, top right, bottom right, bottom left. */
export interface UVs {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x3: number;
    y3: number;
}

export interface TextureOptions {
    source?: TextureSource;
    label?: string;
    /** The part of the source to show; all of it when left out. */
    frame?: Rectangle;
    /** The size before transparent edges were trimmed off. */
    orig?: Rectangle;
    /** Where the frame sits within `orig`. */
    trim?: Rectangle;
    defaultAnchor?: PointData;
    defaultBorders?: TextureBorders;
    /** Quarter turns the packer gave the picture, counted in eighths: 0, 2, 4 or 6. */
    rotate?: number;
    dynamic?: boolean;
}

export type TextureSourceLike = TextureSource | TextureResource | string;

// The direction of each eighth turn, as PixiJS's groupD8 counts them.
const UX = [1, 1, 0, -1, -1, -1, 0, 1];
const UY = [0, 1, 1, 1, 0, -1, -1, -1];
const NORTH_WEST = 5;

/** A rectangle of a TextureSource. */
export class Texture<S extends TextureSource = TextureSource> extends EventEmitter {
    readonly uid = uid();
    label: string;
    destroyed = false;
    frame: Rectangle;
    orig: Rectangle;
    trim: Rectangle | null;
    rotate: number;
    defaultAnchor?: PointData;
    defaultBorders?: TextureBorders;
    /** Without a frame of its own it follows the size of its source. */
    noFrame: boolean;
    dynamic: boolean;
    uvs: UVs = { x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, x3: 0, y3: 0 };

    private _source!: S;
    /** Goes up with every change. */
    _version = 0;
    /** Its row in the frames the engine draws from (scene/nodes.ts). */
    _frame = 0;

    constructor({ source, label, frame, orig, trim, defaultAnchor, defaultBorders, rotate, dynamic }: TextureOptions = {}) {
        super();
        this.label = label ?? '';
        this.noFrame = !frame;
        this.frame = frame ? new Rectangle().copyFrom(frame) : new Rectangle();
        this.source = (source ?? new TextureSource()) as S;
        this.orig = orig ?? this.frame;
        this.trim = trim ?? null;
        this.rotate = rotate ?? 0;
        this.defaultAnchor = defaultAnchor;
        this.defaultBorders = defaultBorders;
        this.dynamic = dynamic ?? false;
        this.updateUvs();
    }

    get source(): S {
        return this._source;
    }
    set source(value: S) {
        this._source?.off('resize', this.update, this);
        this._source = value;
        value.on('resize', this.update, this);
        if (this.orig) this.update();
        else if (this.noFrame) this.frame.set(0, 0, value.width, value.height);
    }

    get width(): number {
        return this.orig.width;
    }
    get height(): number {
        return this.orig.height;
    }

    update(): void {
        if (this.noFrame) this.frame.set(0, 0, this._source.width, this._source.height);
        this.updateUvs();
        this.emit('update', this);
    }

    updateUvs(): void {
        this.placeCorners();
        this._version++;
        writeFrame(this);
    }

    private placeCorners(): void {
        const { uvs, frame } = this;
        const { width, height } = this._source;
        const x = frame.x / width;
        const y = frame.y / height;
        const w = frame.width / width;
        const h = frame.height / height;
        if (!this.rotate) {
            uvs.x0 = uvs.x3 = x;
            uvs.y0 = uvs.y1 = y;
            uvs.x1 = uvs.x2 = x + w;
            uvs.y2 = uvs.y3 = y + h;
            return;
        }
        // From the centre to each corner, turned with the picture.
        const corner = (i: number): [number, number] => {
            const direction = (this.rotate + NORTH_WEST + i * 2) & 7;
            return [x + (w / 2) * (1 + UX[direction]!), y + (h / 2) * (1 + UY[direction]!)];
        };
        [uvs.x0, uvs.y0] = corner(0);
        [uvs.x1, uvs.y1] = corner(1);
        [uvs.x2, uvs.y2] = corner(2);
        [uvs.x3, uvs.y3] = corner(3);
    }

    destroy(destroySource = false): void {
        if (this.destroyed) return;
        this._source?.off('resize', this.update, this);
        if (destroySource) this._source?.destroy();
        this.destroyed = true;
        this.emit('destroy', this);
        this.removeAllListeners();
    }

    static from(id: TextureSourceLike | TextureSourceOptions, skipCache = false): Texture {
        if (typeof id === 'string') return Cache.get<Texture>(id);
        if (id instanceof TextureSource) return new Texture({ source: id });
        const resource = id && 'resource' in id ? id.resource : id;
        if (!skipCache && resource && Cache.has(resource)) return Cache.get<Texture>(resource);
        const texture = new Texture({ source: TextureSource.from(id as TextureResource) });
        if (!skipCache && resource) {
            Cache.set(resource, texture);
            texture.on('destroy', () => Cache.remove(resource));
        }
        return texture;
    }

    static readonly EMPTY: Texture = new Texture({ label: 'EMPTY', source: new TextureSource({ label: 'EMPTY' }) });
    static readonly WHITE: Texture = new Texture({
        label: 'WHITE',
        source: new BufferImageSource({
            resource: new Uint8Array([255, 255, 255, 255]),
            width: 1,
            height: 1,
            label: 'WHITE',
        }) as unknown as TextureSource,
    });
}

// Shared by everything that has no picture: destroying them would break the rest.
Texture.EMPTY.destroy = () => {};
Texture.WHITE.destroy = () => {};
