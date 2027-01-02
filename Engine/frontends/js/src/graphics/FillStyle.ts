import { Color, type ColorSource } from '../Color.js';
import { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import { Texture } from '../textures/Texture.js';
import { CanvasSource, type TextureSource } from '../textures/TextureSource.js';
import type { LineStyle } from './tessellate.js';

export type TextureSpace = 'local' | 'global';

export interface FillStyle {
    color?: ColorSource;
    alpha?: number;
    texture?: Texture | null;
    matrix?: Matrix | null;
    fill?: FillGradient | FillPattern | null;
    /** 'local': the texture is stretched over the shape. 'global': it keeps its own size. */
    textureSpace?: TextureSpace;
}
export interface StrokeStyle extends FillStyle, Partial<LineStyle> {
    /** One pixel of the screen wide, whatever the scale. */
    pixelLine?: boolean;
}
export type FillInput = ColorSource | FillGradient | FillPattern | FillStyle | Texture;
export type StrokeInput = ColorSource | FillGradient | FillPattern | StrokeStyle;

export interface ConvertedFillStyle {
    color: number;
    alpha: number;
    texture: Texture;
    matrix: Matrix | null;
    fill: FillGradient | FillPattern | null;
    textureSpace: TextureSpace;
}
export type ConvertedStrokeStyle = ConvertedFillStyle & LineStyle & { pixelLine: boolean };

export const defaultFillStyle: ConvertedFillStyle = {
    color: 0xffffff,
    alpha: 1,
    texture: Texture.WHITE,
    matrix: null,
    fill: null,
    textureSpace: 'local',
};
export const defaultStrokeStyle: ConvertedStrokeStyle = {
    ...defaultFillStyle,
    width: 1,
    alignment: 0.5,
    miterLimit: 10,
    cap: 'butt',
    join: 'miter',
    pixelLine: false,
};

export interface ColorStop {
    offset: number;
    color: ColorSource;
}
export interface FillGradientOptions {
    type?: 'linear' | 'radial';
    colorStops?: ColorStop[];
    textureSpace?: TextureSpace;
    textureSize?: number;
    start?: PointData;
    end?: PointData;
    center?: PointData;
    innerRadius?: number;
    outerCenter?: PointData;
    outerRadius?: number;
    scale?: number;
    rotation?: number;
}

/** Colours running into each other, along a line or outwards from a point. */
export class FillGradient {
    readonly type: 'linear' | 'radial';
    readonly options: FillGradientOptions;
    readonly colorStops: { offset: number; color: string }[] = [];
    readonly textureSpace: TextureSpace;
    transform = new Matrix();
    private _texture: Texture | null = null;

    constructor(options: FillGradientOptions);
    constructor(x0: number, y0: number, x1: number, y1: number, textureSpace?: TextureSpace);
    constructor(
        options: FillGradientOptions | number = {},
        y0?: number,
        x1?: number,
        y1?: number,
        textureSpace?: TextureSpace,
    ) {
        this.options =
            typeof options === 'number'
                ? { start: { x: options, y: y0! }, end: { x: x1!, y: y1! }, textureSpace }
                : options;
        this.type = this.options.type ?? 'linear';
        this.textureSpace = this.options.textureSpace ?? 'local';
        for (const stop of this.options.colorStops ?? []) this.addColorStop(stop.offset, stop.color);
    }

    addColorStop(offset: number, color: ColorSource): this {
        this.colorStops.push({ offset, color: new Color(color).toHexa() });
        this._texture = null;
        return this;
    }

    get texture(): Texture {
        this._texture ??= this.type === 'linear' ? this.buildLinear() : this.buildRadial();
        return this._texture;
    }

    private paint(gradient: CanvasGradient): CanvasGradient {
        const stops = this.colorStops.length
            ? this.colorStops
            : [
                  { offset: 0, color: 'white' },
                  { offset: 1, color: 'black' },
              ];
        for (const { offset, color } of stops) gradient.addColorStop(offset, color);
        return gradient;
    }

    private buildLinear(): Texture {
        const { start = { x: 0, y: 0 }, end = { x: 0, y: 1 }, textureSize: size = 256 } = this.options;
        const source = new CanvasSource({ width: size, height: 1 });
        const context = source.context2D;
        context.fillStyle = this.paint(context.createLinearGradient(0, 0, size, 0));
        context.fillRect(0, 0, size, 1);
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        this.transform = new Matrix()
            .scale(length / size, 1)
            .rotate(Math.atan2(end.y - start.y, end.x - start.x))
            .translate(start.x, start.y);
        if (this.textureSpace === 'local') this.transform.scale(size, size);
        return new Texture({ source: source as unknown as TextureSource });
    }

    private buildRadial(): Texture {
        const { center = { x: 0.5, y: 0.5 }, innerRadius = 0, outerRadius = 0.5 } = this.options;
        const { outerCenter = center, scale: squash = 1, rotation = 0, textureSize: size = 256 } = this.options;
        const source = new CanvasSource({ width: size, height: size });
        const context = source.context2D;
        const left = outerCenter.x - outerRadius;
        const top = outerCenter.y - outerRadius;
        const scale = size / (outerRadius * 2);
        const cx = (center.x - left) * scale;
        const cy = (center.y - top) * scale;
        const gradient = this.paint(
            context.createRadialGradient(cx, cy, innerRadius * scale, size / 2, size / 2, outerRadius * scale),
        );
        context.fillStyle = this.colorStops[this.colorStops.length - 1]?.color ?? 'black';
        context.fillRect(0, 0, size, size);
        context.fillStyle = gradient;
        context.translate(cx, cy);
        context.rotate(rotation);
        context.scale(1, squash);
        context.translate(-cx, -cy);
        context.fillRect(0, 0, size, size);
        // In local space the texture already covers 0 to 1 of the shape.
        const unit = this.textureSpace === 'local' ? 2 * outerRadius : 1 / scale;
        this.transform = new Matrix().scale(unit, unit).translate(left, top);
        return new Texture({ source: source as unknown as TextureSource });
    }

    destroy(): void {
        this._texture?.destroy(true);
        this._texture = null;
    }
}

/** A texture repeated over the shape at its own size. */
export class FillPattern {
    transform = new Matrix();
    texture: Texture;
    textureSpace: TextureSpace;

    constructor(options: Texture | { texture: Texture; textureSpace?: TextureSpace }, _repetition?: string) {
        this.texture = options instanceof Texture ? options : options.texture;
        this.textureSpace = (options instanceof Texture ? undefined : options.textureSpace) ?? 'global';
    }

    setTransform(transform?: Matrix): void {
        this.transform = transform?.clone() ?? new Matrix();
    }

    destroy(): void {
        this.texture.destroy(true);
    }
}

function convert<T extends ConvertedFillStyle>(value: FillInput | StrokeInput, defaults: T): T {
    if (Color.isColorLike(value)) {
        const color = new Color(value);
        const alpha = color.alpha === 1 ? defaults.alpha : color.alpha;
        return { ...defaults, color: color.toNumber(), alpha, texture: Texture.WHITE };
    }
    if (value instanceof Texture) return { ...defaults, texture: value };
    const isFill = value instanceof FillGradient || value instanceof FillPattern;
    const style = (isFill ? { fill: value } : value) as FillStyle;
    const fill = style.fill;
    if (fill) {
        const { texture, textureSpace } = fill;
        return { ...defaults, ...definedOnly(style), color: 0xffffff, texture, matrix: fill.transform, textureSpace } as T;
    }
    const merged = { ...defaults, ...definedOnly(style) };
    const color = new Color(merged.color);
    return { ...merged, color: color.toNumber(), alpha: merged.alpha * color.alpha, texture: merged.texture } as T;
}

function definedOnly<T extends object>(value: T): Partial<T> {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

export const toFillStyle = (value: FillInput): ConvertedFillStyle => convert(value, defaultFillStyle);
export const toStrokeStyle = (value: StrokeInput): ConvertedStrokeStyle => convert(value, defaultStrokeStyle);
