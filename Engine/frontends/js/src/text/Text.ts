import { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import { Rectangle } from '../maths/shapes.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { type BlendMode, type ContainerOptions, type DestroyOptions, applyOptions } from '../scene/Container.js';
import { AnchoredView } from '../scene/ViewContainer.js';
import { freeFrame, freeSlot, showNothing, showTexture } from '../scene/nodes.js';
import type { Renderer } from '../renderer/Renderer.js';
import { Texture } from '../textures/Texture.js';
import { CanvasSource, type TextureSource } from '../textures/TextureSource.js';
import { CanvasTextMetrics } from './CanvasTextMetrics.js';
import { TextStyle, type TextStyleOptions } from './TextStyle.js';
import { drawText } from './drawText.js';

export type TextString = string | number | { toString(): string };

export interface TextOptions extends ContainerOptions {
    text?: TextString;
    style?: TextStyle | TextStyleOptions;
    /** Pixels per point; the renderer's own when left out. */
    resolution?: number | null;
    anchor?: PointData | number;
    roundPixels?: boolean;
}

/** Text drawn with the browser's fonts, and redrawn whenever it changes. */
export class Text extends AnchoredView {
    private _text = '';
    private _style!: TextStyle;
    private _resolution: number | null = null;
    private readonly _bounds = new Bounds();
    private boundsDirty = true;
    private drawn: { texture: Texture; resolution: number } | null = null;

    constructor(options: TextOptions | TextString = {}, style?: TextStyle | TextStyleOptions) {
        super();
        const isOptions = typeof options === 'object' && Object.getPrototypeOf(options) === Object.prototype;
        const own = (isOptions ? options : { text: options, style }) as TextOptions;
        const { text = '', style: look, resolution = null, width, height, anchor, ...rest } = own;
        this.style = look ?? {};
        this.text = text;
        this._resolution = resolution;
        if (anchor !== undefined) this.anchor = anchor;
        applyOptions(this, rest);
        if (width !== undefined) this.width = width;
        if (height !== undefined) this.height = height;
    }

    private changed(): void {
        this.boundsDirty = true;
        this.forget();
    }

    private forget(): void {
        this._stale();
        if (!this.drawn) return;
        const { texture } = this.drawn;
        this.drawn = null;
        freeFrame(texture);
        freeSlot(texture.source);
        texture.destroy(true);
    }

    protected override onViewChange(): void {
        this.boundsDirty = true;
    }

    get text(): string {
        return this._text;
    }
    set text(value: TextString) {
        const text = value.toString();
        if (text === this._text) return;
        this._text = text;
        this.changed();
    }

    get style(): TextStyle {
        return this._style;
    }
    set style(value: TextStyle | TextStyleOptions) {
        this._style?.off('update', this.changed, this);
        this._style = value instanceof TextStyle ? value : new TextStyle(value);
        this._style.on('update', this.changed, this);
        this.changed();
    }

    get resolution(): number | null {
        return this._resolution;
    }
    set resolution(value: number | null) {
        this._resolution = value;
        this.forget();
    }

    get bounds(): Bounds {
        if (!this.boundsDirty) return this._bounds;
        this.boundsDirty = false;
        let { width, height } = CanvasTextMetrics.measureText(this._text || ' ', this._style);
        if (this._style.trim) {
            const { texture } = this.draw(this.drawn?.resolution ?? 1);
            width = texture.frame.width - this._style.padding * 2;
            height = texture.frame.height - this._style.padding * 2;
        }
        const { _x: ax, _y: ay } = this._anchor;
        return this._bounds.set(-ax * width, -ay * height, (1 - ax) * width, (1 - ay) * height);
    }

    private draw(resolution: number): { texture: Texture; resolution: number } {
        if (this.drawn?.resolution === resolution) return this.drawn;
        this.forget();
        let canvas!: OffscreenCanvas;
        const pixels = drawText(this._text, this._style, resolution, (width, height) => {
            canvas = new OffscreenCanvas(width, height);
            return canvas.getContext('2d', { willReadFrequently: true })!;
        });
        const source = new CanvasSource({ resource: canvas, resolution, label: 'text' });
        const frame = new Rectangle(
            pixels.x / resolution,
            pixels.y / resolution,
            pixels.width / resolution,
            pixels.height / resolution,
        );
        // The padding is not part of the text: the anchor and the position count without it.
        const { padding } = this._style;
        const orig = new Rectangle(0, 0, frame.width - padding * 2, frame.height - padding * 2);
        const trim = new Rectangle(-padding, -padding, frame.width, frame.height);
        const texture = new Texture({ source: source as unknown as TextureSource, frame, orig, trim });
        this.drawn = { texture, resolution };
        return this.drawn;
    }

    protected override drawSelf(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        if (!this._text) return;
        const { texture } = this.draw(this._resolution ?? list.renderer.resolution);
        const { source, uvs, orig, trim } = texture;
        const x = trim!.x - this._anchor._x * orig.width;
        const y = trim!.y - this._anchor._y * orig.height;
        list.quad(source, world, x, y, x + trim!.width, y + trim!.height, uvs, tint, alpha, blend, this.roundPixels);
    }

    override _describe(renderer: Renderer): void {
        if (this._text) showTexture(this._id, this.draw(this._resolution ?? renderer.resolution).texture);
        else showNothing(this._id);
    }

    override destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        this._style.off('update', this.changed, this);
        this.forget();
        super.destroy(options);
    }
}

/**
 * In PixiJS this draws from a sheet of ready-made letters, to change text cheaply.
 * Here it is a Text: same look, and the letters are drawn again when it changes.
 */
export class BitmapText extends Text {}
