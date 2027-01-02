import { Rectangle } from '../maths/shapes.js';
import { Texture } from './Texture.js';
import { TextureSource } from './TextureSource.js';
import type { ScaleMode } from './TextureStyle.js';

export interface PooledTextureOptions {
    width: number;
    height: number;
    resolution?: number;
    antialias?: boolean;
    autoGenerateMipmaps?: boolean;
    scaleMode?: ScaleMode;
}

const powerOfTwo = (size: number): number => 2 ** Math.ceil(Math.log2(Math.max(1, size)));

/**
 * Textures to draw into for a moment. They are at least as large as asked for, and
 * their frame has the size that was asked for.
 */
export class TexturePoolClass {
    private readonly free = new Map<string, Texture[]>();
    private readonly keys = new Map<Texture, string>();

    getOptimalTexture(options: PooledTextureOptions): Texture;
    getOptimalTexture(width: number, height: number, resolution?: number, antialias?: boolean): Texture;
    getOptimalTexture(first: PooledTextureOptions | number, second = 1, third = 1): Texture {
        const options = typeof first === 'object' ? first : { width: first, height: second, resolution: third };
        const { width, height, resolution = 1, scaleMode = 'linear' } = options as PooledTextureOptions;
        const pixelWidth = powerOfTwo(Math.ceil(width * resolution - 1e-6));
        const pixelHeight = powerOfTwo(Math.ceil(height * resolution - 1e-6));
        const key = `${pixelWidth}:${pixelHeight}:${scaleMode}`;
        let texture = this.free.get(key)?.pop();
        if (!texture) {
            const source = new TextureSource({ width: pixelWidth, height: pixelHeight, resolution: 1, scaleMode });
            texture = new Texture({ source, frame: new Rectangle(), label: 'pooled' });
            this.keys.set(texture, key);
        }
        texture.source.resize(pixelWidth / resolution, pixelHeight / resolution, resolution);
        texture.frame.set(0, 0, width, height);
        texture.updateUvs();
        return texture;
    }

    getSameSizeTexture(texture: Texture, antialias = false): Texture {
        const { width, height } = texture.frame;
        return this.getOptimalTexture({ width, height, resolution: texture.source.resolution, antialias });
    }

    returnTexture(texture: Texture, _resetStyle = false): void {
        const key = this.keys.get(texture);
        if (key === undefined) return;
        const free = this.free.get(key) ?? [];
        this.free.set(key, free);
        if (!free.includes(texture)) free.push(texture);
    }

    /** Lets go of every texture that is not in use. */
    clear(destroyTextures = true): void {
        for (const texture of [...this.free.values()].flat()) {
            this.keys.delete(texture);
            if (destroyTextures) texture.destroy(true);
        }
        this.free.clear();
    }
}

export const TexturePool = new TexturePoolClass();
