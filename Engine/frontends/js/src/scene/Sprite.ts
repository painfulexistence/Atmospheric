import { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { Texture, type TextureSourceLike } from '../textures/Texture.js';
import { type BlendMode, type ContainerOptions, type DestroyOptions, applyOptions } from './Container.js';
import { AnchoredView } from './ViewContainer.js';

export interface SpriteOptions extends ContainerOptions {
    texture?: Texture;
    anchor?: PointData | number;
    roundPixels?: boolean;
}

export class Sprite extends AnchoredView {
    private _texture: Texture = Texture.EMPTY;
    private _bounds = new Bounds();
    private _boundsDirty = true;
    /** A size asked for before the picture was there, or to keep when it changes. */
    private _width = 0;
    private _height = 0;

    constructor(options: SpriteOptions | Texture = Texture.EMPTY) {
        super();
        const { texture = Texture.EMPTY, anchor, width, height, ...rest } =
            options instanceof Texture ? { texture: options } : (options as SpriteOptions);
        this.texture = texture;
        const at = anchor ?? texture.defaultAnchor;
        if (at !== undefined) this.anchor = at;
        applyOptions(this, rest);
        if (width !== undefined) this.width = width;
        if (height !== undefined) this.height = height;
    }

    static from(source: Texture | TextureSourceLike, skipCache = false): Sprite {
        return new Sprite(source instanceof Texture ? source : Texture.from(source, skipCache));
    }

    get texture(): Texture {
        return this._texture;
    }
    set texture(value: Texture) {
        const texture = value ?? Texture.EMPTY;
        if (texture === this._texture) return;
        this._texture.off('update', this.onTextureUpdate, this);
        this._texture = texture;
        texture.on('update', this.onTextureUpdate, this);
        this.onTextureUpdate();
    }

    private onTextureUpdate(): void {
        this._boundsDirty = true;
        if (this._width) this.width = this._width;
        if (this._height) this.height = this._height;
    }

    protected override onViewChange(): void {
        this._boundsDirty = true;
    }

    /** The size of the whole picture, trimmed edges included. */
    get bounds(): Bounds {
        if (this._boundsDirty) {
            this._boundsDirty = false;
            const { width, height } = this._texture.orig;
            const { _x: ax, _y: ay } = this._anchor;
            this._bounds.set(-ax * width, -ay * height, (1 - ax) * width, (1 - ay) * height);
        }
        return this._bounds;
    }

    /** What is really drawn: the picture without the edges its packer cut off. */
    get visualBounds(): Bounds {
        const { trim, orig } = this._texture;
        if (!trim) return this.bounds;
        const left = trim.x - this._anchor._x * orig.width;
        const top = trim.y - this._anchor._y * orig.height;
        return new Bounds(left, top, left + trim.width, top + trim.height);
    }

    override get width(): number {
        return Math.abs(this.scale.x) * this._texture.orig.width;
    }
    override set width(value: number) {
        const size = this._texture.orig.width;
        this.scale.x = size ? (value / size) * (Math.sign(this.scale.x) || 1) : Math.sign(this.scale.x) || 1;
        this._width = value;
    }

    override get height(): number {
        return Math.abs(this.scale.y) * this._texture.orig.height;
    }
    override set height(value: number) {
        const size = this._texture.orig.height;
        this.scale.y = size ? (value / size) * (Math.sign(this.scale.y) || 1) : Math.sign(this.scale.y) || 1;
        this._height = value;
    }

    override setSize(value: number | { width: number; height?: number }, height?: number): void {
        const size = typeof value === 'object' ? value : { width: value, height };
        const { _width, _height } = this;
        this.width = size.width;
        this.height = size.height ?? size.width;
        // As in PixiJS: only a size set through width and height outlives the texture.
        this._width = _width;
        this._height = _height;
    }

    override get _isPictureMask(): boolean {
        return this._texture !== Texture.WHITE; // that one is a plain rectangle
    }

    protected override drawSelf(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const texture = this._texture;
        if (texture === Texture.EMPTY || texture.destroyed) return;
        const { minX, minY, maxX, maxY } = this.visualBounds;
        list.quad(texture.source, world, minX, minY, maxX, maxY, texture.uvs, tint, alpha, blend, this.roundPixels);
    }

    override destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        const texture = this._texture;
        texture.off('update', this.onTextureUpdate, this);
        super.destroy(options);
        const withTexture = typeof options === 'boolean' ? options : options?.texture;
        const withSource = typeof options === 'boolean' ? options : options?.textureSource;
        if (withTexture) texture.destroy(withSource);
    }
}
