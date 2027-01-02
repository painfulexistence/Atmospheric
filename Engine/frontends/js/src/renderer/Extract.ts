import type { ColorSource } from '../Color.js';
import { withBytes } from '../engine/module.js';
import type { Rectangle } from '../maths/shapes.js';
import type { Container } from '../scene/Container.js';
import type { RenderTexture } from '../textures/RenderTexture.js';
import { Texture } from '../textures/Texture.js';
import type { TextureSourceOptions } from '../textures/TextureSource.js';
import type { Renderer } from './Renderer.js';

export interface GenerateTextureOptions {
    target: Container;
    /** The part of the container to draw, in its own space; its bounds when left out. */
    frame?: Rectangle;
    resolution?: number;
    clearColor?: ColorSource;
    antialias?: boolean;
    defaultAnchor?: { x: number; y: number };
    textureSourceOptions?: TextureSourceOptions<null>;
}

export interface ExtractOptions extends Omit<GenerateTextureOptions, 'target'> {
    target: Container | Texture;
}

export interface ExtractImageOptions extends ExtractOptions {
    format?: 'png' | 'jpg' | 'webp';
    /** 0 to 1 */
    quality?: number;
}

const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** Gets pictures back from the GPU. That makes it wait, so it is for saving, not for every frame. */
export class ExtractSystem {
    constructor(private readonly renderer: Renderer) {}

    private with<T>(input: Container | Texture | ExtractOptions, use: (texture: Texture) => T): T {
        const options = 'target' in input ? (input as ExtractOptions) : { target: input as Container | Texture };
        const { target } = options;
        if (target instanceof Texture) return use(target);
        const texture = this.renderer.generateTexture({ ...options, target });
        try {
            return use(texture);
        } finally {
            texture.destroy(true);
        }
    }

    /** RGBA, rows from the top, colours multiplied by alpha. */
    pixels(input: Container | Texture | ExtractOptions): { pixels: Uint8ClampedArray; width: number; height: number } {
        return this.with(input, ({ frame, source }) => {
            if (source.isFloat) throw new Error('Only textures with 8-bit colours can be read');
            const { resolution } = source;
            const x = Math.round(frame.x * resolution);
            const y = Math.round(frame.y * resolution);
            const width = Math.max(1, Math.round(frame.width * resolution));
            const height = Math.max(1, Math.round(frame.height * resolution));
            const pixels = new Uint8ClampedArray(width * height * 4);
            const id = source.resource ? this.renderer._textureId(source) : this.renderer._targetId(source);
            const { engine } = this.renderer;
            if (id === undefined) return { pixels, width, height };
            withBytes(engine, pixels, (pointer) => {
                engine.readTexture(id, x, y, width, height, pointer);
                pixels.set(engine.HEAPU8.subarray(pointer, pointer + pixels.length));
            });
            return { pixels, width, height };
        });
    }

    canvas(input: Container | Texture | ExtractOptions): HTMLCanvasElement {
        const { pixels, width, height } = this.pixels(input);
        for (let i = 0; i < pixels.length; i += 4) {
            const alpha = pixels[i + 3]!;
            if (alpha === 0 || alpha === 255) continue;
            for (let k = i; k < i + 3; k++) pixels[k] = Math.round((pixels[k]! * 255) / alpha);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const image = new ImageData(width, height);
        image.data.set(pixels);
        canvas.getContext('2d')!.putImageData(image, 0, 0);
        return canvas;
    }

    /** A data URL. */
    async base64(input: Container | Texture | ExtractImageOptions): Promise<string> {
        const { format = 'png', quality } = input as ExtractImageOptions;
        return this.canvas(input).toDataURL(TYPES[format], quality);
    }

    async image(input: Container | Texture | ExtractImageOptions): Promise<HTMLImageElement> {
        const image = new Image();
        image.src = await this.base64(input);
        await image.decode();
        return image;
    }

    texture(input: Container | Texture | ExtractOptions): Texture | RenderTexture {
        if (input instanceof Texture) return input;
        const target = 'target' in input ? (input as ExtractOptions).target : input;
        return target instanceof Texture ? target : this.renderer.generateTexture(input as GenerateTextureOptions);
    }

    /** Offers the picture to the user as a file. */
    download(input: (ExtractOptions & { filename?: string }) | Container | Texture): void {
        const link = document.createElement('a');
        link.download = (input as { filename?: string }).filename ?? 'image.png';
        link.href = this.canvas(input).toDataURL('image/png');
        link.click();
    }
}
