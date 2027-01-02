import type { ColorSource } from '../Color.js';
import type { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { multiplyColors } from '../Color.js';
import { type BlendMode, type ContainerOptions, type DestroyOptions, applyOptions } from '../scene/Container.js';
import { SPECIAL_DRAWING } from '../scene/Container.js';
import { ViewContainer } from '../scene/ViewContainer.js';
import { showGeometry, showNothing } from '../scene/nodes.js';
import type { Renderer } from '../renderer/Renderer.js';
import type { Texture } from '../textures/Texture.js';
import type { ConvertedFillStyle, ConvertedStrokeStyle, FillInput, StrokeInput } from './FillStyle.js';
import { GraphicsContext } from './GraphicsContext.js';
import type { GraphicsPath } from './GraphicsPath.js';
import type { RoundedPoint } from './tessellate.js';

export interface GraphicsOptions extends ContainerOptions {
    context?: GraphicsContext;
    roundPixels?: boolean;
}

/** Draws shapes and lines. Everything it draws lives in its context. */
export class Graphics extends ViewContainer {
    private _context: GraphicsContext;
    /** Its own context goes with it; one it was given stays for others. */
    private owned: GraphicsContext | null = null;

    constructor(options: GraphicsOptions | GraphicsContext = {}) {
        super();
        const { context, ...rest } = options instanceof GraphicsContext ? { context: options } : options;
        if (!context) this.owned = new GraphicsContext();
        this._context = context ?? this.owned!;
        this._context.on('update', this.onContextChange, this);
        this.onContextChange();
        applyOptions(this, rest as ContainerOptions);
    }

    get context(): GraphicsContext {
        return this._context;
    }
    set context(value: GraphicsContext) {
        if (value === this._context) return;
        this._context.off('update', this.onContextChange, this);
        this.owned?.destroy();
        this.owned = null;
        this._context = value;
        value.on('update', this.onContextChange, this);
        this.onContextChange();
    }

    private onContextChange(): void {
        this._stale();
        // How wide these are depends on where they are drawn.
        this._setSpecial(SPECIAL_DRAWING, this._context._hasPixelLines);
    }

    /** Its triangles are kept by the engine and shared by all that show this context. */
    override _describe(renderer: Renderer): void {
        const { a, b, c, d } = this.worldTransform;
        const scale = Math.sqrt(Math.abs(a * d - b * c)) * renderer.resolution;
        const geometry = this._context._build(1 / (scale || 1));
        if (geometry.parts.length) showGeometry(this._id, renderer._geometryId(geometry));
        else showNothing(this._id);
    }

    get bounds(): Bounds {
        return this._context.bounds;
    }

    override containsPoint(point: PointData): boolean {
        return this._context.containsPoint(point);
    }

    override maskPieces(): number[][] {
        return this._context.maskPieces;
    }

    protected override drawSelf(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const scale = Math.sqrt(Math.abs(world.a * world.d - world.b * world.c));
        const geometry = this._context._build(1 / (scale || 1));
        for (const { firstIndex, indexCount, source, color, alpha: own } of geometry.parts) {
            list.geometry(geometry, firstIndex, indexCount, source, world, multiplyColors(color, tint), own * alpha, blend);
        }
    }

    override destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        const withContext = typeof options === 'boolean' ? options : options?.context;
        this._context.off('update', this.onContextChange, this);
        if (this.owned) this.owned.destroy();
        else if (withContext) this._context.destroy();
        super.destroy(options);
    }

    clone(deep = false): Graphics {
        return new Graphics(deep ? this._context.clone() : this._context);
    }

    get fillStyle(): ConvertedFillStyle {
        return this._context.fillStyle;
    }
    set fillStyle(value: FillInput) {
        this._context.fillStyle = value;
    }
    get strokeStyle(): ConvertedStrokeStyle {
        return this._context.strokeStyle;
    }
    set strokeStyle(value: StrokeInput) {
        this._context.strokeStyle = value;
    }

    setFillStyle(...args: Parameters<GraphicsContext['setFillStyle']>): this {
        this._context.setFillStyle(...args);
        return this;
    }
    setStrokeStyle(...args: Parameters<GraphicsContext['setStrokeStyle']>): this {
        this._context.setStrokeStyle(...args);
        return this;
    }
    fill(style?: FillInput, alpha?: number): this {
        this._context.fill(style, alpha);
        return this;
    }
    stroke(style?: StrokeInput): this {
        this._context.stroke(style);
        return this;
    }
    cut(): this {
        this._context.cut();
        return this;
    }
    texture(texture: Texture, tint?: ColorSource, dx?: number, dy?: number, dw?: number, dh?: number): this {
        this._context.texture(texture, tint, dx, dy, dw, dh);
        return this;
    }
    beginPath(): this {
        this._context.beginPath();
        return this;
    }
    moveTo(x: number, y: number): this {
        this._context.moveTo(x, y);
        return this;
    }
    lineTo(x: number, y: number): this {
        this._context.lineTo(x, y);
        return this;
    }
    arc(...args: Parameters<GraphicsContext['arc']>): this {
        this._context.arc(...args);
        return this;
    }
    arcTo(...args: Parameters<GraphicsContext['arcTo']>): this {
        this._context.arcTo(...args);
        return this;
    }
    arcToSvg(...args: Parameters<GraphicsContext['arcToSvg']>): this {
        this._context.arcToSvg(...args);
        return this;
    }
    bezierCurveTo(...args: Parameters<GraphicsContext['bezierCurveTo']>): this {
        this._context.bezierCurveTo(...args);
        return this;
    }
    quadraticCurveTo(...args: Parameters<GraphicsContext['quadraticCurveTo']>): this {
        this._context.quadraticCurveTo(...args);
        return this;
    }
    closePath(): this {
        this._context.closePath();
        return this;
    }
    path(path: GraphicsPath): this {
        this._context.path(path);
        return this;
    }
    rect(x: number, y: number, w: number, h: number): this {
        this._context.rect(x, y, w, h);
        return this;
    }
    roundRect(x: number, y: number, w: number, h: number, radius?: number): this {
        this._context.roundRect(x, y, w, h, radius);
        return this;
    }
    circle(x: number, y: number, radius: number): this {
        this._context.circle(x, y, radius);
        return this;
    }
    ellipse(x: number, y: number, radiusX: number, radiusY: number): this {
        this._context.ellipse(x, y, radiusX, radiusY);
        return this;
    }
    poly(points: number[] | PointData[], close?: boolean): this {
        this._context.poly(points, close);
        return this;
    }
    star(...args: Parameters<GraphicsContext['star']>): this {
        this._context.star(...args);
        return this;
    }
    regularPoly(...args: Parameters<GraphicsContext['regularPoly']>): this {
        this._context.regularPoly(...args);
        return this;
    }
    roundPoly(...args: Parameters<GraphicsContext['roundPoly']>): this {
        this._context.roundPoly(...args);
        return this;
    }
    roundShape(points: RoundedPoint[], radius: number, useQuadratic?: boolean, smoothness?: number): this {
        this._context.roundShape(points, radius, useQuadratic, smoothness);
        return this;
    }
    filletRect(...args: Parameters<GraphicsContext['filletRect']>): this {
        this._context.filletRect(...args);
        return this;
    }
    chamferRect(...args: Parameters<GraphicsContext['chamferRect']>): this {
        this._context.chamferRect(...args);
        return this;
    }
    save(): this {
        this._context.save();
        return this;
    }
    restore(): this {
        this._context.restore();
        return this;
    }
    getTransform(): Matrix {
        return this._context.getTransform();
    }
    resetTransform(): this {
        this._context.resetTransform();
        return this;
    }
    rotateTransform(angle: number): this {
        this._context.rotate(angle);
        return this;
    }
    scaleTransform(x: number, y?: number): this {
        this._context.scale(x, y);
        return this;
    }
    translateTransform(x: number, y?: number): this {
        this._context.translate(x, y);
        return this;
    }
    setTransform(...args: Parameters<GraphicsContext['setTransform']>): this {
        this._context.setTransform(...args);
        return this;
    }
    transform(...args: Parameters<GraphicsContext['transform']>): this {
        this._context.transform(...args);
        return this;
    }
    clear(): this {
        this._context.clear();
        return this;
    }
}
