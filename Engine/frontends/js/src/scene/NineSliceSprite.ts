import { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { Texture } from '../textures/Texture.js';
import { type BlendMode, type DestroyOptions, applyOptions } from './Container.js';
import type { SpriteOptions } from './Sprite.js';
import { cutUvs } from './TilingSprite.js';
import { AnchoredView } from './ViewContainer.js';

export interface NineSliceSpriteOptions extends SpriteOptions {
    texture: Texture;
    leftWidth?: number;
    topHeight?: number;
    rightWidth?: number;
    bottomHeight?: number;
}

/** A frame or a button: its corners keep their size, the rest stretches. */
export class NineSliceSprite extends AnchoredView {
    private _texture: Texture;
    private _leftWidth: number;
    private _topHeight: number;
    private _rightWidth: number;
    private _bottomHeight: number;
    private _width: number;
    private _height: number;
    private readonly _bounds = new Bounds();

    constructor(options: NineSliceSpriteOptions | Texture) {
        super();
        const own = options instanceof Texture ? { texture: options } : options;
        const { texture, leftWidth, topHeight, rightWidth, bottomHeight, width, height, anchor, ...rest } =
            own as NineSliceSpriteOptions;
        const borders = texture.defaultBorders;
        this._texture = texture;
        texture.on('update', this._stale, this);
        this._leftWidth = leftWidth ?? borders?.left ?? 10;
        this._topHeight = topHeight ?? borders?.top ?? 10;
        this._rightWidth = rightWidth ?? borders?.right ?? 10;
        this._bottomHeight = bottomHeight ?? borders?.bottom ?? 10;
        this._width = width ?? texture.width;
        this._height = height ?? texture.height;
        const at = anchor ?? texture.defaultAnchor;
        if (at !== undefined) this.anchor = at;
        applyOptions(this, rest);
    }

    protected override onViewChange(): void {
        this._stale();
    }

    get texture(): Texture {
        return this._texture;
    }
    set texture(value: Texture) {
        this._texture.off('update', this._stale, this);
        this._texture = value;
        value.on('update', this._stale, this);
        this._stale();
    }
    get leftWidth(): number {
        return this._leftWidth;
    }
    set leftWidth(value: number) {
        this._leftWidth = value;
        this._stale();
    }
    get topHeight(): number {
        return this._topHeight;
    }
    set topHeight(value: number) {
        this._topHeight = value;
        this._stale();
    }
    get rightWidth(): number {
        return this._rightWidth;
    }
    set rightWidth(value: number) {
        this._rightWidth = value;
        this._stale();
    }
    get bottomHeight(): number {
        return this._bottomHeight;
    }
    set bottomHeight(value: number) {
        this._bottomHeight = value;
        this._stale();
    }

    override get width(): number {
        return this._width;
    }
    override set width(value: number) {
        this._width = value;
        this._stale();
    }
    override get height(): number {
        return this._height;
    }
    override set height(value: number) {
        this._height = value;
        this._stale();
    }
    override setSize(value: number | { width: number; height?: number }, height?: number): void {
        const size = typeof value === 'object' ? value : { width: value, height };
        this._width = size.width;
        this._height = size.height ?? size.width;
        this._stale();
    }

    get originalWidth(): number {
        return this.texture.width;
    }
    get originalHeight(): number {
        return this.texture.height;
    }

    get bounds(): Bounds {
        const { _x: ax, _y: ay } = this._anchor;
        return this._bounds.set(
            -ax * this._width,
            -ay * this._height,
            (1 - ax) * this._width,
            (1 - ay) * this._height,
        );
    }

    protected override drawSelf(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const { texture, leftWidth, rightWidth, topHeight, bottomHeight } = this;
        const { minX, minY, maxX, maxY } = this.bounds;
        // Corners larger than the box shrink together.
        const shrinkX = Math.min(1, this._width / (leftWidth + rightWidth) || 1);
        const shrinkY = Math.min(1, this._height / (topHeight + bottomHeight) || 1);
        const shrink = Math.min(shrinkX, shrinkY);
        const xs = [minX, minX + leftWidth * shrink, maxX - rightWidth * shrink, maxX];
        const ys = [minY, minY + topHeight * shrink, maxY - bottomHeight * shrink, maxY];
        const us = [0, leftWidth / texture.width, 1 - rightWidth / texture.width, 1];
        const vs = [0, topHeight / texture.height, 1 - bottomHeight / texture.height, 1];
        for (let row = 0; row < 3; row++) {
            for (let column = 0; column < 3; column++) {
                const x0 = xs[column]!;
                const y0 = ys[row]!;
                const x1 = xs[column + 1]!;
                const y1 = ys[row + 1]!;
                if (x1 <= x0 || y1 <= y0) continue;
                const uvs = cutUvs(texture.uvs, us[column]!, vs[row]!, us[column + 1]!, vs[row + 1]!);
                list.quad(texture.source, world, x0, y0, x1, y1, uvs, tint, alpha, blend, this.roundPixels);
            }
        }
    }

    override destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        this._texture.off('update', this._stale, this);
        super.destroy(options);
    }
}
