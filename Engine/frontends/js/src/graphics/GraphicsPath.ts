import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import { Point, type PointData } from '../maths/Point.js';
import { Circle, Ellipse, Polygon, Rectangle, RoundedRectangle, type ShapePrimitive } from '../maths/shapes.js';
import { parseSVGPath } from './svgPath.js';
import {
    type RoundedPoint,
    buildAdaptiveBezier,
    buildAdaptiveQuadratic,
    buildArc,
    buildArcTo,
    buildArcToSvg,
    roundedShapeArc,
    roundedShapeQuadraticCurve,
} from './tessellate.js';

export interface PathShape {
    shape: ShapePrimitive;
    transform?: Matrix;
    holes?: PathShape[];
}

const isPlain = (m: Matrix | undefined): boolean => !m || m.isIdentity();

/** Shapes and lines, to be filled, stroked or cut out. */
export class GraphicsPath {
    /** Whether shapes inside an earlier one are holes in it, as in an SVG path. */
    checkForHoles: boolean;
    private _shapes: PathShape[] = [];
    private current: Polygon | null = null;

    constructor(source?: string | GraphicsPath, checkForHoles = false) {
        this.checkForHoles = checkForHoles;
        if (typeof source === 'string') parseSVGPath(source, this);
        else if (source) this.addPath(source);
    }

    /** What the path is made of, the line being drawn included. */
    get shapes(): PathShape[] {
        const shapes =
            this.current && this.current.points.length > 2
                ? [...this._shapes, { shape: openPolygon(this.current) }]
                : this._shapes;
        return this.checkForHoles ? nestHoles(shapes) : shapes;
    }

    get bounds(): Bounds {
        const bounds = new Bounds();
        for (const { shape, transform } of this.shapes) bounds.addRect(shape.getBounds(), transform);
        return bounds;
    }

    clone(): GraphicsPath {
        const path = new GraphicsPath(undefined, this.checkForHoles);
        path._shapes = this._shapes.slice();
        path.current = this.current ? openPolygon(this.current) : null;
        return path;
    }

    clear(): this {
        this._shapes = [];
        this.current = null;
        return this;
    }

    transform(matrix: Matrix): this {
        this._shapes = this.shapes.map((s) => transformed(s, matrix));
        this.current = null;
        return this;
    }

    getLastPoint(out: Point): Point {
        if (this.current) return out.set(this.current.lastX, this.current.lastY);
        const last = this._shapes[this._shapes.length - 1];
        if (!last) return out.set(0, 0);
        const { x, y } = last.shape as unknown as PointData;
        out.set(x, y);
        if (last.transform) last.transform.apply(out, out);
        return out;
    }

    private add(shape: ShapePrimitive, transform?: Matrix): this {
        this.endPoly(false);
        this._shapes.push(isPlain(transform) ? { shape } : { shape, transform });
        return this;
    }

    private endPoly(close: boolean): void {
        if (this.current && this.current.points.length > 2) {
            this.current.closePath = close;
            this._shapes.push({ shape: this.current });
        }
        this.current = null;
    }

    /** The points of the line being drawn; a new one goes on from the last shape. */
    private pen(start = true): number[] {
        if (!this.current) {
            const from = start ? this.getLastPoint(new Point()) : null;
            this.current = new Polygon(from ? [from.x, from.y] : []);
        }
        return this.current.points;
    }

    moveTo(x: number, y: number): this {
        this.endPoly(false);
        this.current = new Polygon([x, y]);
        return this;
    }

    lineTo(x: number, y: number): this {
        const points = this.pen();
        if (points[points.length - 2] !== x || points[points.length - 1] !== y) points.push(x, y);
        return this;
    }

    arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise?: boolean): this {
        buildArc(this.pen(false), x, y, radius, start, end, counterclockwise);
        return this;
    }

    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): this {
        buildArcTo(this.pen(), x1, y1, x2, y2, radius);
        return this;
    }

    arcToSvg(
        rx: number,
        ry: number,
        xAxisRotation: number,
        largeArcFlag: number,
        sweepFlag: number,
        x: number,
        y: number,
    ): this {
        const points = this.pen();
        const fromX = points[points.length - 2]!;
        const fromY = points[points.length - 1]!;
        buildArcToSvg(points, fromX, fromY, x, y, rx, ry, xAxisRotation, largeArcFlag, sweepFlag);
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
        const points = this.pen();
        const fromX = points[points.length - 2]!;
        const fromY = points[points.length - 1]!;
        buildAdaptiveBezier(points, fromX, fromY, cp1x, cp1y, cp2x, cp2y, x, y, smoothness);
        return this;
    }

    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number, smoothness?: number): this {
        const points = this.pen();
        const fromX = points[points.length - 2]!;
        const fromY = points[points.length - 1]!;
        buildAdaptiveQuadratic(points, fromX, fromY, cpx, cpy, x, y, smoothness);
        return this;
    }

    closePath(): this {
        this.endPoly(true);
        return this;
    }

    addPath(path: GraphicsPath, transform?: Matrix): this {
        this.endPoly(false);
        for (const shape of path.shapes) {
            this._shapes.push(isPlain(transform) ? shape : transformed(shape, transform!));
        }
        return this;
    }

    rect(x: number, y: number, w: number, h: number, transform?: Matrix): this {
        return this.add(new Rectangle(x, y, w, h), transform);
    }

    circle(x: number, y: number, radius: number, transform?: Matrix): this {
        return this.add(new Circle(x, y, radius), transform);
    }

    ellipse(x: number, y: number, radiusX: number, radiusY: number, transform?: Matrix): this {
        return this.add(new Ellipse(x, y, radiusX, radiusY), transform);
    }

    roundRect(x: number, y: number, w: number, h: number, radius?: number, transform?: Matrix): this {
        return this.add(new RoundedRectangle(x, y, w, h, radius), transform);
    }

    poly(points: number[] | PointData[], close = true, transform?: Matrix): this {
        const polygon = new Polygon(points);
        polygon.closePath = close;
        return this.add(polygon, transform);
    }

    regularPoly(x: number, y: number, radius: number, sides: number, rotation = 0, transform?: Matrix): this {
        const count = Math.max(sides | 0, 3);
        const points: number[] = [];
        for (let i = 0; i < count; i++) {
            const angle = rotation - Math.PI / 2 - (i * Math.PI * 2) / count;
            points.push(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
        }
        return this.poly(points, true, transform);
    }

    roundPoly(
        x: number,
        y: number,
        radius: number,
        sides: number,
        corner: number,
        rotation = 0,
        smoothness?: number,
    ): this {
        const count = Math.max(sides | 0, 3);
        if (corner <= 0) return this.regularPoly(x, y, radius, count, rotation);
        // A hair less than the side, so that two corners never meet in one point.
        const cut = Math.min(corner, radius * Math.sin(Math.PI / count) - 1e-3);
        const inner = ((count - 2) * Math.PI) / count / 2;
        for (let i = 0; i < count; i++) {
            const angle = (i * Math.PI * 2) / count - Math.PI / 2 + rotation;
            const x0 = x + radius * Math.cos(angle);
            const y0 = y + radius * Math.sin(angle);
            const into = angle + Math.PI + inner;
            const away = angle - Math.PI - inner;
            this[i === 0 ? 'moveTo' : 'lineTo'](x0 + cut * Math.cos(into), y0 + cut * Math.sin(into));
            this.quadraticCurveTo(x0, y0, x0 + cut * Math.cos(away), y0 + cut * Math.sin(away), smoothness);
        }
        return this.closePath();
    }

    roundShape(points: RoundedPoint[], radius: number, useQuadratic = false, smoothness?: number): this {
        if (points.length < 3) return this;
        if (useQuadratic) roundedShapeQuadraticCurve(this, points, radius, smoothness);
        else roundedShapeArc(this, points, radius);
        return this.closePath();
    }

    /** Corners cut round: outwards when `fillet` is positive, inwards when negative. */
    filletRect(x: number, y: number, width: number, height: number, fillet: number): this {
        if (fillet === 0) return this.rect(x, y, width, height);
        const most = Math.min(width, height) / 2;
        const inset = Math.min(most, Math.max(-most, fillet));
        const right = x + width;
        const bottom = y + height;
        const dir = inset < 0 ? -inset : 0;
        const size = Math.abs(inset);
        return this.moveTo(x, y + size)
            .arcTo(x + dir, y + dir, x + size, y, size)
            .lineTo(right - size, y)
            .arcTo(right - dir, y + dir, right, y + size, size)
            .lineTo(right, bottom - size)
            .arcTo(right - dir, bottom - dir, right - size, bottom, size)
            .lineTo(x + size, bottom)
            .arcTo(x + dir, bottom - dir, x, bottom - size, size)
            .closePath();
    }

    /** Corners cut straight. */
    chamferRect(x: number, y: number, width: number, height: number, chamfer: number, transform?: Matrix): this {
        if (chamfer <= 0) return this.rect(x, y, width, height, transform);
        const c = Math.min(chamfer, width / 2, height / 2);
        const right = x + width;
        const bottom = y + height;
        const corners = [
            [x + c, y],
            [right - c, y],
            [right, y + c],
            [right, bottom - c],
            [right - c, bottom],
            [x + c, bottom],
            [x, bottom - c],
            [x, y + c],
        ] as const;
        const points = corners.filter(([px, py], i) => {
            const [nx, ny] = corners[(i + 1) % corners.length]!;
            return px !== nx || py !== ny;
        });
        return this.poly(
            points.flatMap(([px, py]) => [px, py]),
            true,
            transform,
        );
    }

    star(
        x: number,
        y: number,
        points: number,
        radius: number,
        innerRadius = 0,
        rotation = 0,
        transform?: Matrix,
    ): this {
        const corners: number[] = [];
        for (let i = 0; i < points * 2; i++) {
            const r = i % 2 ? innerRadius || radius / 2 : radius;
            const angle = (i * Math.PI) / points - Math.PI / 2 + rotation;
            corners.push(x + r * Math.cos(angle), y + r * Math.sin(angle));
        }
        return this.poly(corners, true, transform);
    }
}

function openPolygon(polygon: Polygon): Polygon {
    const copy = new Polygon(polygon.points.slice());
    copy.closePath = false;
    return copy;
}

function transformed({ shape, transform, holes }: PathShape, matrix: Matrix): PathShape {
    return {
        shape,
        transform: transform ? transform.clone().prepend(matrix) : matrix.clone(),
        holes: holes?.map((hole) => transformed(hole, matrix)),
    };
}

/** Puts each polygon that lies inside the one before it into that one, as a hole. */
function nestHoles(shapes: PathShape[]): PathShape[] {
    const out: PathShape[] = [];
    let main: PathShape | null = null;
    for (const entry of shapes) {
        if (entry.shape instanceof Polygon) {
            if (main && (main.shape as Polygon).containsPolygon(entry.shape)) {
                main.holes!.push(entry);
                continue;
            }
            main = { ...entry, holes: entry.holes?.slice() ?? [] };
            out.push(main);
        } else {
            out.push(entry);
        }
    }
    return out;
}
