import type { PointData } from '../maths/Point.js';
import { Rectangle } from '../maths/shapes.js';
import { Texture, type TextureBorders } from '../textures/Texture.js';
import type { TextureSource } from '../textures/TextureSource.js';

interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** One picture of a sheet, as TexturePacker writes it. */
export interface SpritesheetFrameData {
    frame: Box;
    trimmed?: boolean;
    rotated?: boolean;
    sourceSize?: { w: number; h: number };
    spriteSourceSize?: Partial<Box>;
    anchor?: PointData;
    borders?: TextureBorders;
}

export interface SpritesheetData {
    frames: Record<string, SpritesheetFrameData>;
    animations?: Record<string, string[]>;
    meta: {
        scale: number | string;
        image?: string;
        size?: { w: number; h: number };
        related_multi_packs?: string[];
        [key: string]: unknown;
    };
}

/** Many pictures on one image. */
export class Spritesheet<S extends SpritesheetData = SpritesheetData> {
    textures = {} as Record<keyof S['frames'], Texture>;
    animations = {} as Record<keyof NonNullable<S['animations']>, Texture[]>;
    linkedSheets: Spritesheet[] = [];
    readonly resolution: number;
    readonly textureSource: TextureSource;
    private readonly cachePrefix: string;

    constructor(
        readonly texture: Texture | TextureSource,
        readonly data: S,
        options: { cachePrefix?: string } = {},
    ) {
        this.textureSource = texture instanceof Texture ? texture.source : texture;
        this.cachePrefix = options.cachePrefix ?? '';
        this.resolution = Number.parseFloat(String(data.meta.scale)) || 1;
        // The sheet was drawn this many times larger than its pictures should appear.
        if (this.resolution !== 1) this.textureSource.resolution = this.resolution;
    }

    parse(): Promise<Record<string, Texture>> {
        return Promise.resolve(this.parseSync());
    }

    parseSync(): Record<string, Texture> {
        const scale = 1 / this.resolution;
        for (const [name, data] of Object.entries(this.data.frames)) {
            const { frame: box, rotated, trimmed } = data;
            const source = { ...box, ...data.sourceSize };
            const frame = rotated
                ? new Rectangle(box.x * scale, box.y * scale, box.h * scale, box.w * scale)
                : new Rectangle(box.x * scale, box.y * scale, box.w * scale, box.h * scale);
            const edge = data.spriteSourceSize;
            (this.textures as Record<string, Texture>)[name] = new Texture({
                source: this.textureSource,
                label: name,
                frame,
                orig: new Rectangle(0, 0, source.w * scale, source.h * scale),
                trim:
                    trimmed !== false && edge
                        ? new Rectangle((edge.x ?? 0) * scale, (edge.y ?? 0) * scale, box.w * scale, box.h * scale)
                        : undefined,
                rotate: rotated ? 2 : 0,
                defaultAnchor: data.anchor,
                defaultBorders: data.borders,
            });
        }
        for (const [name, frames] of Object.entries(this.data.animations ?? {})) {
            (this.animations as Record<string, Texture[]>)[name] = frames.map(
                (frame) => (this.textures as Record<string, Texture>)[frame]!,
            );
        }
        return this.textures;
    }

    /** The names its textures go by in the cache. */
    get cacheKeys(): [string, Texture][] {
        return Object.entries(this.textures as Record<string, Texture>).map(([name, texture]) => [
            this.cachePrefix + name,
            texture,
        ]);
    }

    destroy(destroyBase = false): void {
        for (const texture of Object.values(this.textures as Record<string, Texture>)) texture.destroy();
        if (destroyBase) this.textureSource.destroy();
    }
}
