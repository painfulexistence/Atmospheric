import type { PointData } from './Point.js';

/** What a Graphics is made of, a hit area, a mask. */
export interface ShapePrimitive {
    readonly type: string;
    contains(x: number, y: number): boolean;
    /**
     * Whether a line of `width` along the edge covers the point. `alignment` is
     * how much of the line lies inside: 1 all, 0.5 half, 0 none.
     */
    strokeContains(x: number, y: number, width: number, alignment?: number): boolean;
    getBounds(out?: Rectangle): Rectangle;
    clone(): ShapePrimitive;
    /** The corners along the edge, as x0, y0, x1, y1… Empty when there is no area. */
    outline(): number[];
    /** False for a polygon left open: its stroke does not join the ends. */
    readonly closePath?: boolean;
}

function distanceToSegmentSquared(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
    const x = ax + t * dx - px;
    const y = ay + t * dy - py;
    return x * x + y * y;
}

function outlineContains(shape: ShapePrimitive, x: number, y: number, width: number, alignment: number): boolean {
    const points = shape.outline();
    const reach = width * (shape.contains(x, y) ? alignment : 1 - alignment);
    const last = points.length - (shape.closePath === false ? 2 : 0);
    for (let i = 0; i < last; i += 2) {
        const j = (i + 2) % points.length;
        const distance = distanceToSegmentSquared(x, y, points[i]!, points[i + 1]!, points[j]!, points[j + 1]!);
        if (distance <= reach * reach) return true;
    }
    return false;
}

/**
 * A quarter-turn-symmetric outline: circle, ellipse, rounded rectangle. `dx` and
 * `dy` are half the straight edges between the corners. The number of steps is
 * PixiJS's, so a circle has the same corners in both.
 */
function roundOutline(x: number, y: number, dx: number, dy: number, rx: number, ry: number): number[] {
    const points: number[] = [];
    if (rx < 0 || ry < 0 || dx < 0 || dy < 0 || rx + dx <= 0 || ry + dy <= 0) return points;
    const steps = Math.ceil(2.3 * Math.sqrt(rx + ry));
    const corners: [number, number, number][] = [
        [1, 1, 0],
        [-1, 1, Math.PI / 2],
        [-1, -1, Math.PI],
        [1, -1, Math.PI * 1.5],
    ];
    for (const [sx, sy, start] of corners) {
        // Without a straight edge the next corner starts where this one ends.
        const straight = start % Math.PI === 0 ? dx > 0 : dy > 0;
        const count = steps === 0 ? 0 : straight ? steps : steps - 1;
        for (let i = 0; i <= count; i++) {
            const angle = start + (steps === 0 ? 0 : ((Math.PI / 2) * i) / steps);
            points.push(x + sx * dx + Math.cos(angle) * rx, y + sy * dy + Math.sin(angle) * ry);
        }
    }
    return points;
}

export class Rectangle implements ShapePrimitive {
    readonly type = 'rectangle';
    x: number;
    y: number;
    width: number;
    height: number;

    constructor(x: number | string = 0, y: number | string = 0, width: number | string = 0, height: number | string = 0) {
        this.x = Number(x);
        this.y = Number(y);
        this.width = Number(width);
        this.height = Number(height);
    }

    static get EMPTY(): Rectangle {
        return new Rectangle();
    }

    get left(): number {
        return this.x;
    }
    get right(): number {
        return this.x + this.width;
    }
    get top(): number {
        return this.y;
    }
    get bottom(): number {
        return this.y + this.height;
    }

    isEmpty(): boolean {
        return this.left === this.right || this.top === this.bottom;
    }

    set(x: number, y: number, width: number, height: number): this {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
        return this;
    }

    contains(x: number, y: number): boolean {
        if (this.width <= 0 || this.height <= 0) return false;
        return x >= this.x && x < this.x + this.width && y >= this.y && y < this.y + this.height;
    }

    strokeContains(x: number, y: number, width: number, alignment = 0.5): boolean {
        if (this.width === 0 || this.height === 0) return false;
        const outer = width * (1 - alignment);
        const inner = width - outer;
        return (
            x >= this.x - outer &&
            x <= this.x + this.width + outer &&
            y >= this.y - outer &&
            y <= this.y + this.height + outer &&
            !(
                x > this.x + inner &&
                x < this.x + this.width - inner &&
                y > this.y + inner &&
                y < this.y + this.height - inner
            )
        );
    }

    intersects(other: Rectangle): boolean {
        return this.right > other.left && this.left < other.right && this.bottom > other.top && this.top < other.bottom;
    }

    containsRect(other: Rectangle): boolean {
        return other.x >= this.x && other.y >= this.y && other.right <= this.right && other.bottom <= this.bottom;
    }

    pad(x = 0, y = x): this {
        return this.set(this.x - x, this.y - y, this.width + x * 2, this.height + y * 2);
    }

    /** Shrinks this to the part inside `other`. */
    fit(other: Rectangle): this {
        const x1 = Math.max(this.x, other.x);
        const x2 = Math.min(this.right, other.right);
        const y1 = Math.max(this.y, other.y);
        const y2 = Math.min(this.bottom, other.bottom);
        return this.set(x1, y1, Math.max(x2 - x1, 0), Math.max(y2 - y1, 0));
    }

    enlarge(other: Rectangle): this {
        const x1 = Math.min(this.x, other.x);
        const y1 = Math.min(this.y, other.y);
        const x2 = Math.max(this.right, other.right);
        const y2 = Math.max(this.bottom, other.bottom);
        return this.set(x1, y1, x2 - x1, y2 - y1);
    }

    /** Grows to whole pixels of `resolution`. */
    ceil(resolution = 1, eps = 0.001): this {
        const x2 = Math.ceil((this.right - eps) * resolution) / resolution;
        const y2 = Math.ceil((this.bottom - eps) * resolution) / resolution;
        const x = Math.floor((this.x + eps) * resolution) / resolution;
        const y = Math.floor((this.y + eps) * resolution) / resolution;
        return this.set(x, y, x2 - x, y2 - y);
    }

    scale(x: number, y = x): this {
        return this.set(this.x * x, this.y * y, this.width * x, this.height * y);
    }

    copyFrom(r: { x: number; y: number; width: number; height: number }): this {
        return this.set(r.x, r.y, r.width, r.height);
    }

    copyTo(r: Rectangle): Rectangle {
        return r.copyFrom(this);
    }

    clone(): Rectangle {
        return new Rectangle(this.x, this.y, this.width, this.height);
    }

    getBounds(out = new Rectangle()): Rectangle {
        return out.copyFrom(this);
    }

    outline(): number[] {
        const { x, y, right, bottom } = this;
        if (this.width <= 0 || this.height <= 0) return [];
        return [x, y, right, y, right, bottom, x, bottom];
    }
}

export class Circle implements ShapePrimitive {
    readonly type = 'circle';

    constructor(
        public x = 0,
        public y = 0,
        public radius = 0,
    ) {}

    contains(x: number, y: number): boolean {
        if (this.radius <= 0) return false;
        const dx = this.x - x;
        const dy = this.y - y;
        return dx * dx + dy * dy <= this.radius * this.radius;
    }

    strokeContains(x: number, y: number, width: number, alignment = 0.5): boolean {
        if (this.radius === 0) return false;
        const distance = Math.hypot(this.x - x, this.y - y);
        return distance <= this.radius + width * (1 - alignment) && distance > this.radius - width * alignment;
    }

    getBounds(out = new Rectangle()): Rectangle {
        return out.set(this.x - this.radius, this.y - this.radius, this.radius * 2, this.radius * 2);
    }

    clone(): Circle {
        return new Circle(this.x, this.y, this.radius);
    }

    outline(): number[] {
        return roundOutline(this.x, this.y, 0, 0, this.radius, this.radius);
    }
}

export class Ellipse implements ShapePrimitive {
    readonly type = 'ellipse';

    constructor(
        public x = 0,
        public y = 0,
        public halfWidth = 0,
        public halfHeight = 0,
    ) {}

    contains(x: number, y: number): boolean {
        if (this.halfWidth <= 0 || this.halfHeight <= 0) return false;
        const nx = (x - this.x) / this.halfWidth;
        const ny = (y - this.y) / this.halfHeight;
        return nx * nx + ny * ny <= 1;
    }

    strokeContains(x: number, y: number, width: number, alignment = 0.5): boolean {
        return outlineContains(this, x, y, width, alignment);
    }

    getBounds(out = new Rectangle()): Rectangle {
        return out.set(this.x - this.halfWidth, this.y - this.halfHeight, this.halfWidth * 2, this.halfHeight * 2);
    }

    clone(): Ellipse {
        return new Ellipse(this.x, this.y, this.halfWidth, this.halfHeight);
    }

    outline(): number[] {
        return roundOutline(this.x, this.y, 0, 0, this.halfWidth, this.halfHeight);
    }
}

export class RoundedRectangle implements ShapePrimitive {
    readonly type = 'roundedRectangle';

    constructor(
        public x = 0,
        public y = 0,
        public width = 0,
        public height = 0,
        public radius = 20,
    ) {}

    private get corner(): number {
        return Math.max(0, Math.min(this.radius, this.width / 2, this.height / 2));
    }

    contains(x: number, y: number): boolean {
        if (this.width <= 0 || this.height <= 0) return false;
        if (x < this.x || x > this.x + this.width || y < this.y || y > this.y + this.height) return false;
        const r = this.corner;
        // How far the point reaches into a corner square; outside them, 0.
        const dx = Math.max(this.x + r - x, x - (this.x + this.width - r), 0);
        const dy = Math.max(this.y + r - y, y - (this.y + this.height - r), 0);
        return dx * dx + dy * dy <= r * r;
    }

    strokeContains(x: number, y: number, width: number, alignment = 0.5): boolean {
        return outlineContains(this, x, y, width, alignment);
    }

    getBounds(out = new Rectangle()): Rectangle {
        return out.set(this.x, this.y, this.width, this.height);
    }

    clone(): RoundedRectangle {
        return new RoundedRectangle(this.x, this.y, this.width, this.height, this.radius);
    }

    outline(): number[] {
        const r = this.corner;
        const halfWidth = this.width / 2;
        const halfHeight = this.height / 2;
        return roundOutline(this.x + halfWidth, this.y + halfHeight, halfWidth - r, halfHeight - r, r, r);
    }
}

export class Polygon implements ShapePrimitive {
    readonly type = 'polygon';
    points: number[];
    closePath = true;

    constructor(points: number[] | PointData[]);
    constructor(...points: number[] | PointData[]);
    constructor(...points: (number[] | PointData[])[] | number[] | PointData[]) {
        const list = (Array.isArray(points[0]) ? points[0] : points) as (number | PointData)[];
        this.points = list.flatMap((p) => (typeof p === 'number' ? p : [p.x, p.y]));
    }

    get x(): number {
        return this.points[this.points.length - 2] ?? 0;
    }
    get y(): number {
        return this.points[this.points.length - 1] ?? 0;
    }
    get lastX(): number {
        return this.x;
    }
    get lastY(): number {
        return this.y;
    }
    get startX(): number {
        return this.points[0] ?? 0;
    }
    get startY(): number {
        return this.points[1] ?? 0;
    }

    isClockwise(): boolean {
        let area = 0;
        const points = this.points;
        for (let i = 0; i < points.length; i += 2) {
            const j = (i + 2) % points.length;
            area += (points[j]! - points[i]!) * (points[j + 1]! + points[i + 1]!);
        }
        return area < 0;
    }

    contains(x: number, y: number): boolean {
        let inside = false;
        const points = this.points;
        for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
            const xi = points[i]!;
            const yi = points[i + 1]!;
            const xj = points[j]!;
            const yj = points[j + 1]!;
            if (yi > y !== yj > y && x < (xj - xi) * ((y - yi) / (yj - yi)) + xi) inside = !inside;
        }
        return inside;
    }

    containsPolygon(other: Polygon): boolean {
        const box = this.getBounds();
        if (!box.containsRect(other.getBounds())) return false;
        for (let i = 0; i < other.points.length; i += 2) {
            if (!this.contains(other.points[i]!, other.points[i + 1]!)) return false;
        }
        return true;
    }

    strokeContains(x: number, y: number, width: number, alignment = 0.5): boolean {
        return outlineContains(this, x, y, width, alignment);
    }

    getBounds(out = new Rectangle()): Rectangle {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < this.points.length; i += 2) {
            minX = Math.min(minX, this.points[i]!);
            maxX = Math.max(maxX, this.points[i]!);
            minY = Math.min(minY, this.points[i + 1]!);
            maxY = Math.max(maxY, this.points[i + 1]!);
        }
        if (minX === Infinity) return out.set(0, 0, 0, 0);
        return out.set(minX, minY, maxX - minX, maxY - minY);
    }

    clone(): Polygon {
        const polygon = new Polygon(this.points.slice());
        polygon.closePath = this.closePath;
        return polygon;
    }

    outline(): number[] {
        return this.points.slice();
    }
}

export class Triangle extends Polygon {
    constructor(
        public x1 = 0,
        public y1 = 0,
        public x2 = 0,
        public y2 = 0,
        public x3 = 0,
        public y3 = 0,
    ) {
        super([x1, y1, x2, y2, x3, y3]);
    }
}

