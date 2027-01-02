import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import { ObservablePoint, type PointData } from '../maths/Point.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { Texture, type TextureSourceLike, type UVs } from '../textures/Texture.js';
import { type BlendMode, type DestroyOptions, SPECIAL_DRAWING, applyOptions } from './Container.js';
import type { SpriteOptions } from './Sprite.js';
import { AnchoredView } from './ViewContainer.js';

export interface TilingSpriteOptions extends SpriteOptions {
    tilePosition?: PointData;
    tileScale?: PointData;
    tileRotation?: number;
    applyAnchorToTexture?: boolean;
}

/** Fills a box with copies of a texture, which may be one of an atlas. */
export class TilingSprite extends AnchoredView {
    private _texture: Texture = Texture.EMPTY;
    private _width = 256;
    private _height = 256;
    private readonly _bounds = new Bounds();
    readonly _tilePosition = new ObservablePoint(() => this._stale());
    readonly _tileScale = new ObservablePoint(() => this._stale(), 1, 1);
    private _tileRotation = 0;
    private _applyAnchorToTexture = false;

    constructor(options: TilingSpriteOptions | Texture = Texture.EMPTY, width?: number, height?: number) {
        super();
        const own = options instanceof Texture ? { texture: options, width, height } : options;
        const { texture = Texture.EMPTY, width: w, height: h, ...rest } = own;
        this.texture = texture;
        this._width = w ?? 256;
        this._height = h ?? 256;
        applyOptions(this, rest);
    }

    static from(source: Texture | TextureSourceLike, options: TilingSpriteOptions = {}): TilingSprite {
        return new TilingSprite({ ...options, texture: source instanceof Texture ? source : Texture.from(source) });
    }

    get texture(): Texture {
        return this._texture;
    }
    set texture(value: Texture) {
        this._texture.off('update', this._stale, this);
        this._texture = value ?? Texture.EMPTY;
        this._texture.on('update', this._stale, this);
        this._stale();
    }

    protected override onViewChange(): void {
        this._stale();
    }

    get tileRotation(): number {
        return this._tileRotation;
    }
    set tileRotation(value: number) {
        this._tileRotation = value;
        // Its edges are cut with a mask.
        this._setSpecial(SPECIAL_DRAWING, value !== 0);
        this._stale();
    }
    get applyAnchorToTexture(): boolean {
        return this._applyAnchorToTexture;
    }
    set applyAnchorToTexture(value: boolean) {
        this._applyAnchorToTexture = value;
        this._stale();
    }

    get tilePosition(): ObservablePoint {
        return this._tilePosition;
    }
    set tilePosition(value: PointData) {
        this._tilePosition.copyFrom(value);
    }

    get tileScale(): ObservablePoint {
        return this._tileScale;
    }
    set tileScale(value: PointData | number) {
        if (typeof value === 'number') this._tileScale.set(value);
        else this._tileScale.copyFrom(value);
    }

    // The size is the box's own: changing it shows more tiles, not larger ones.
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
        const texture = this._texture;
        const { width, height } = texture.orig;
        if (texture === Texture.EMPTY || !width || !height || !this._tileScale.x || !this._tileScale.y) return;

        const box = this.bounds;
        const tiles = new Matrix()
            .scale(this._tileScale.x, this._tileScale.y)
            .rotate(this.tileRotation)
            .translate(this._tilePosition.x, this._tilePosition.y);
        // The pattern starts at the corner of the box, or at its anchor.
        if (!this.applyAnchorToTexture) tiles.translate(box.minX, box.minY);

        // The box as the tiles see it: how many columns and rows reach into it.
        const covered = new Bounds();
        covered.addBounds(box, tiles.clone().invert());
        const epsilon = 1e-6;
        const firstColumn = Math.floor(covered.minX / width + epsilon);
        const lastColumn = Math.ceil(covered.maxX / width - epsilon);
        const firstRow = Math.floor(covered.minY / height + epsilon);
        const lastRow = Math.ceil(covered.maxY / height - epsilon);

        const toFrame = tiles.clone().prepend(world);
        // Straight tiles are cut by hand; turned ones need a mask for the edges.
        const turned = this.tileRotation !== 0;
        if (turned) {
            const { a, b, c, d, tx, ty } = world;
            const at = (x: number, y: number): [number, number] => [a * x + c * y + tx, b * x + d * y + ty];
            list.pushClip([
                ...at(box.minX, box.minY),
                ...at(box.maxX, box.minY),
                ...at(box.maxX, box.maxY),
                ...at(box.minX, box.maxY),
            ]);
        }
        const trim = texture.trim;
        for (let row = firstRow; row < lastRow; row++) {
            for (let column = firstColumn; column < lastColumn; column++) {
                const left = column * width + (trim?.x ?? 0);
                const top = row * height + (trim?.y ?? 0);
                const right = left + (trim?.width ?? width);
                const bottom = top + (trim?.height ?? height);
                const x0 = turned ? left : Math.max(left, covered.minX);
                const y0 = turned ? top : Math.max(top, covered.minY);
                const x1 = turned ? right : Math.min(right, covered.maxX);
                const y1 = turned ? bottom : Math.min(bottom, covered.maxY);
                if (x1 <= x0 || y1 <= y0) continue;
                const uvs = cutUvs(
                    texture.uvs,
                    (x0 - left) / (right - left),
                    (y0 - top) / (bottom - top),
                    (x1 - left) / (right - left),
                    (y1 - top) / (bottom - top),
                );
                list.quad(texture.source, toFrame, x0, y0, x1, y1, uvs, tint, alpha, blend, this.roundPixels);
            }
        }
        if (turned) list.popMask();
    }

    override destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        this._texture.off('update', this._stale, this);
        super.destroy(options);
    }
}

/** The part of a texture from (u0, v0) to (u1, v1), each 0 to 1. */
export function cutUvs(uvs: UVs, u0: number, v0: number, u1: number, v1: number): UVs {
    const ux = uvs.x1 - uvs.x0;
    const uy = uvs.y1 - uvs.y0;
    const vx = uvs.x3 - uvs.x0;
    const vy = uvs.y3 - uvs.y0;
    return {
        x0: uvs.x0 + ux * u0 + vx * v0,
        y0: uvs.y0 + uy * u0 + vy * v0,
        x1: uvs.x0 + ux * u1 + vx * v0,
        y1: uvs.y0 + uy * u1 + vy * v0,
        x2: uvs.x0 + ux * u1 + vx * v1,
        y2: uvs.y0 + uy * u1 + vy * v1,
        x3: uvs.x0 + ux * u0 + vx * v1,
        y3: uvs.y0 + uy * u0 + vy * v1,
    };
}
