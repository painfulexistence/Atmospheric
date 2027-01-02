import { Texture, type TextureOptions } from './Texture.js';
import { TextureSource, type TextureSourceOptions } from './TextureSource.js';

export interface RenderTextureOptions extends TextureSourceOptions<null> {
    dynamic?: boolean;
    textureOptions?: TextureOptions;
}

/** A texture to draw into: `renderer.render({ container, target: renderTexture })`. */
export class RenderTexture extends Texture {
    static create({ dynamic = false, textureOptions, ...options }: RenderTextureOptions = {}): RenderTexture {
        return new RenderTexture({
            ...textureOptions,
            source: new TextureSource(options) as unknown as TextureSource,
            dynamic,
        });
    }

    /** What was drawn is lost when the size changes. */
    resize(width: number, height: number, resolution?: number): this {
        this.source.resize(width, height, resolution);
        return this;
    }
}
