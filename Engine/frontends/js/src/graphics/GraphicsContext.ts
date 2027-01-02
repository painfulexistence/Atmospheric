import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource } from '../Color.js';
import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import { Point, type PointData } from '../maths/Point.js';
import { Polygon } from '../maths/shapes.js';
import { StageGeometry } from '../renderer/StageGeometry.js';
import type { Texture } from '../textures/Texture.js';
import { uid } from '../utils.js';
import {
    type ConvertedFillStyle,
    type ConvertedStrokeStyle,
    type FillInput,
    type StrokeInput,
    defaultFillStyle,
    defaultStrokeStyle,
    toFillStyle,
    toStrokeStyle,
} from './FillStyle.js';
import { GraphicsPath, type PathShape } from './GraphicsPath.js';
import { buildGeometry, maskPiecesOf, shapesOf } from './buildGeometry.js';
import type { RoundedPoint } from './tessellate.js';

export type GraphicsInstruction =
    | { action: 'fill'; style: ConvertedFillStyle; path: GraphicsPath; hole?: GraphicsPath }
    | { action: 'stroke'; style: ConvertedStrokeStyle; path: GraphicsPath; hole?: GraphicsPath }
    | {
          action: 'texture';
          image: Texture;
          dx: number;
          dy: number;
          dw: number;
          dh: number;
          transform: Matrix;
          alpha: number;
          tint: number;
      };

interface State {
    transform: Matrix;
    fillStyle: ConvertedFillStyle;
    strokeStyle: ConvertedStrokeStyle;
}

const scratch = new Matrix();

/** A drawing, which any number of Graphics may show. */
export class GraphicsContext extends EventEmitter<{ update: [GraphicsContext]; destroy: [GraphicsContext] }> {
    static defaultFillStyle = defaultFillStyle;
    static defaultStrokeStyle = defaultStrokeStyle;

    readonly uid = uid();
    instructions: GraphicsInstruction[] = [];
    destroyed = false;
    batchMode = 'auto';

    private path_ = new GraphicsPath();
    private _transform = new Matrix();
    private _fillStyle: ConvertedFillStyle = { ...defaultFillStyle };
    private _strokeStyle: ConvertedStrokeStyle = { ...defaultStrokeStyle };
    private stack: State[] = [];
    /** Whether anything was drawn since the last fill or stroke: if not, they share a path. */
    private moved = false;
    private _bounds: Bounds | null = null;
    private masks: number[][] | null = null;
    private built: { geometry: StageGeometry; pixel: number } | null = null;
    /** Whether any line is always one pixel wide. */
    _hasPixelLines = false;
    private stale = true;

    clone(): GraphicsContext {
        const copy = new GraphicsContext();
        copy.instructions = this.instructions.map((instruction) => ({ ...instruction }));
        copy._hasPixelLines = this._hasPixelLines;
        copy.path_ = this.path_.clone();
        copy._transform = this._transform.clone();
        copy._fillStyle = { ...this._fillStyle };
        copy._strokeStyle = { ...this._strokeStyle };
        copy.stack = this.stack.slice();
        return copy;
    }

    get fillStyle(): ConvertedFillStyle {
        return this._fillStyle;
    }
    set fillStyle(value: FillInput) {
        this._fillStyle = toFillStyle(value);
    }
    get strokeStyle(): ConvertedStrokeStyle {
        return this._strokeStyle;
    }
    set strokeStyle(value: StrokeInput) {
        this._strokeStyle = toStrokeStyle(value);
    }

    setFillStyle(style: FillInput): this {
        this.fillStyle = style;
        return this;
    }

    setStrokeStyle(style: StrokeInput): this {
        this.strokeStyle = style;
        return this;
    }

    private changed(): this {
        this._bounds = null;
        this.masks = null;
        this.stale = true;
        this.emit('update', this);
        return this;
    }

    private get draw(): GraphicsPath {
        this.moved = true;
        return this.path_;
    }

    private at(x: number, y: number): [number, number] {
        const { a, b, c, d, tx, ty } = this._transform;
        return [a * x + c * y + tx, b * x + d * y + ty];
    }

    texture(texture: Texture, tint?: ColorSource, dx = 0, dy = 0, dw = 0, dh = 0): this {
        this.instructions.push({
            action: 'texture',
            image: texture,
            dx,
            dy,
            dw: dw || texture.frame.width,
            dh: dh || texture.frame.height,
            transform: this._transform.clone(),
            alpha: this._fillStyle.alpha,
            tint: tint === undefined ? 0xffffff : new Color(tint).toNumber(),
        });
        return this.changed();
    }

    beginPath(): this {
        this.path_ = new GraphicsPath();
        return this;
    }

    private take(other: 'fill' | 'stroke'): GraphicsPath {
        const last = this.instructions[this.instructions.length - 1];
        const shared = !this.moved && last?.action === other;
        const path = shared ? last.path : this.path_.clone();
        this.startOver();
        this.moved = false;
        return path;
    }

    private startOver(): void {
        const { x, y } = this.path_.getLastPoint(new Point());
        this.path_.clear().moveTo(x, y);
    }

    fill(style?: FillInput, alpha?: number): this {
        const path = this.take('stroke');
        if (style !== undefined && style !== null) {
            this.fillStyle = alpha !== undefined && Color.isColorLike(style) ? { color: style, alpha } : style;
        }
        this.instructions.push({ action: 'fill', style: this._fillStyle, path });
        return this.changed();
    }

    stroke(style?: StrokeInput): this {
        const path = this.take('fill');
        if (style !== undefined && style !== null) this.strokeStyle = style;
        this.instructions.push({ action: 'stroke', style: this._strokeStyle, path });
        this._hasPixelLines ||= this._strokeStyle.pixelLine;
        return this.changed();
    }

    /** Cuts the path out of what was filled last. */
    cut(): this {
        const hole = this.path_.clone();
        for (let i = 1; i <= 2; i++) {
            const last = this.instructions[this.instructions.length - i];
            if (!last || last.action === 'texture') continue;
            if (last.hole) {
                last.hole.addPath(hole);
            } else {
                last.hole = hole;
                break;
            }
        }
        this.startOver();
        return this.changed();
    }

    moveTo(x: number, y: number): this {
        this.draw.moveTo(...this.at(x, y));
        return this;
    }
    lineTo(x: number, y: number): this {
        this.draw.lineTo(...this.at(x, y));
        return this;
    }
    arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise?: boolean): this {
        this.draw.arc(...this.at(x, y), radius, start, end, counterclockwise);
        return this;
    }
    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): this {
        this.draw.arcTo(...this.at(x1, y1), ...this.at(x2, y2), radius);
        return this;
    }
    arcToSvg(rx: number, ry: number, rotation: number, large: number, sweep: number, x: number, y: number): this {
        this.draw.arcToSvg(rx, ry, rotation, large, sweep, ...this.at(x, y));
        return this;
    }
    bezierCurveTo(
        cp1x: number,
        cp1y: number,
        cp2x: number,
        cp2y: number,
        x: number,
        y: number,
        smoothness?: number,
    ): this {
        this.draw.bezierCurveTo(...this.at(cp1x, cp1y), ...this.at(cp2x, cp2y), ...this.at(x, y), smoothness);
        return this;
    }
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number, smoothness?: number): this {
        this.draw.quadraticCurveTo(...this.at(cpx, cpy), ...this.at(x, y), smoothness);
        return this;
    }
    closePath(): this {
        this.draw.closePath();
        return this;
    }
    path(path: GraphicsPath): this {
        this.draw.addPath(path, this._transform.clone());
        return this;
    }
    rect(x: number, y: number, w: number, h: number): this {
        this.draw.rect(x, y, w, h, this._transform.clone());
        return this;
    }
    roundRect(x: number, y: number, w: number, h: number, radius?: number): this {
        this.draw.roundRect(x, y, w, h, radius, this._transform.clone());
        return this;
    }
    circle(x: number, y: number, radius: number): this {
        this.draw.circle(x, y, radius, this._transform.clone());
        return this;
    }
    ellipse(x: number, y: number, radiusX: number, radiusY: number): this {
        this.draw.ellipse(x, y, radiusX, radiusY, this._transform.clone());
        return this;
    }
    poly(points: number[] | PointData[], close = true): this {
        this.draw.poly(points, close, this._transform.clone());
        return this;
    }
    star(x: number, y: number, points: number, radius: number, innerRadius = 0, rotation = 0): this {
        this.draw.star(x, y, points, radius, innerRadius, rotation, this._transform.clone());
        return this;
    }
    // These four ignore the transform, as they do in PixiJS.
    regularPoly(x: number, y: number, radius: number, sides: number, rotation = 0, transform?: Matrix): this {
        this.draw.regularPoly(x, y, radius, sides, rotation, transform);
        return this;
    }
    roundPoly(x: number, y: number, radius: number, sides: number, corner: number, rotation = 0): this {
        this.draw.roundPoly(x, y, radius, sides, corner, rotation);
        return this;
    }
    roundShape(points: RoundedPoint[], radius: number, useQuadratic?: boolean, smoothness?: number): this {
        this.draw.roundShape(points, radius, useQuadratic, smoothness);
        return this;
    }
    filletRect(x: number, y: number, width: number, height: number, fillet: number): this {
        this.draw.filletRect(x, y, width, height, fillet);
        return this;
    }
    chamferRect(x: number, y: number, width: number, height: number, chamfer: number, transform?: Matrix): this {
        this.draw.chamferRect(x, y, width, height, chamfer, transform);
        return this;
    }

    save(): this {
        this.stack.push({
            transform: this._transform.clone(),
            fillStyle: { ...this._fillStyle },
            strokeStyle: { ...this._strokeStyle },
        });
        return this;
    }

    restore(): this {
        const state = this.stack.pop();
        if (state) {
            this._transform = state.transform;
            this._fillStyle = state.fillStyle;
            this._strokeStyle = state.strokeStyle;
        }
        return this;
    }

    getTransform(): Matrix {
        return this._transform;
    }
    resetTransform(): this {
        this._transform.identity();
        return this;
    }
    rotate(angle: number): this {
        this._transform.rotate(angle);
        return this;
    }
    scale(x: number, y = x): this {
        this._transform.scale(x, y);
        return this;
    }
    translate(x: number, y = x): this {
        this._transform.translate(x, y);
        return this;
    }
    setTransform(a: number | Matrix, b = 0, c = 0, d = 1, dx = 0, dy = 0): this {
        if (a instanceof Matrix) this._transform.copyFrom(a);
        else this._transform.set(a, b, c, d, dx, dy);
        return this;
    }
    transform(a: number | Matrix, b = 0, c = 0, d = 1, dx = 0, dy = 0): this {
        this._transform.append(a instanceof Matrix ? a : scratch.set(a, b, c, d, dx, dy));
        return this;
    }

    clear(): this {
        this.path_.clear();
        this.instructions = [];
        this._hasPixelLines = false;
        this._transform.identity();
        return this.changed();
    }

    get bounds(): Bounds {
        if (this._bounds) return this._bounds;
        const bounds = new Bounds();
        for (const instruction of this.instructions) {
            if (instruction.action === 'texture') {
                const { dx, dy, dw, dh, transform } = instruction;
                bounds.addFrame(dx, dy, dx + dw, dy + dh, transform);
                continue;
            }
            const box = instruction.path.bounds;
            if (instruction.action === 'stroke') {
                const { width, alignment, join, miterLimit } = instruction.style;
                let padding = width * (1 - alignment);
                if (join === 'miter') padding *= longestMiter(instruction.path.shapes, miterLimit);
                box.pad(padding);
            }
            bounds.addBounds(box);
        }
        if (!bounds.isValid) bounds.set(0, 0, 0, 0);
        this._bounds = bounds;
        return bounds;
    }

    containsPoint(point: PointData): boolean {
        if (!this.bounds.containsPoint(point.x, point.y)) return false;
        const local = new Point();
        const inside = (entry: PathShape, test: (shape: PathShape['shape']) => boolean): boolean => {
            if (entry.transform) entry.transform.applyInverse(point, local);
            else local.copyFrom(point);
            return test(entry.shape);
        };
        return this.instructions.some((instruction) => {
            if (instruction.action === 'texture') return false;
            return shapesOf(instruction).some((entry) => {
                if (instruction.action === 'stroke') {
                    const { width, alignment } = instruction.style;
                    return inside(entry, (shape) => shape.strokeContains(local.x, local.y, width, alignment));
                }
                const contains = (e: PathShape): boolean => inside(e, (shape) => shape.contains(local.x, local.y));
                return contains(entry) && !entry.holes?.some(contains);
            });
        });
    }

    /** For a mask: what is drawn, as convex polygons. */
    get maskPieces(): number[][] {
        this.masks ??= maskPiecesOf(this.instructions);
        return this.masks;
    }

    /** The triangles; `pixel` is how wide a pixel of the screen is in this drawing's space. */
    _build(pixel: number): StageGeometry {
        const width = this.stale || !this.built || this._hasPixelLines ? pixel : this.built.pixel;
        if (!this.built || this.stale || this.built.pixel !== width) {
            const geometry = this.built?.geometry ?? new StageGeometry();
            geometry.parts = buildGeometry(this.instructions, geometry, width);
            this.built = { geometry, pixel: width };
            this.stale = false;
        }
        return this.built.geometry;
    }

    destroy(_options?: unknown): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.built?.geometry.destroy();
        this.built = null;
        this.instructions = [];
        this.emit('destroy', this);
        this.removeAllListeners();
    }
}

/** How far the sharpest corner reaches, in half line widths. */
function longestMiter(shapes: PathShape[], limit: number): number {
    let longest = 1;
    for (const { shape } of shapes) {
        if (!(shape instanceof Polygon) || shape.points.length < 6) continue;
        const { points } = shape;
        const n = points.length;
        for (let i = 0; i < n; i += 2) {
            if (!shape.closePath && (i === 0 || i === n - 2)) continue;
            const ax = points[(i - 2 + n) % n]! - points[i]!;
            const ay = points[(i - 1 + n) % n]! - points[i + 1]!;
            const bx = points[(i + 2) % n]! - points[i]!;
            const by = points[(i + 3) % n]! - points[i + 1]!;
            const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
            if (lengths < 1e-12) continue;
            const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / lengths));
            const sinHalf = Math.sqrt((1 - cos) / 2);
            if (sinHalf >= 1e-6) longest = Math.max(longest, Math.min(1 / sinHalf, limit));
        }
    }
    return longest;
}
