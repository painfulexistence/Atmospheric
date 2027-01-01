import type { Matrix } from './Matrix.js';
import { Rectangle } from './shapes.js';

/** A box that grows around what is added to it. */
export class Bounds {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    /** Applied to what is added, unless the call brings its own. */
    matrix: Matrix | null = null;

    constructor(minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity) {
        this.set(minX, minY, maxX, maxY);
    }

    get isValid(): boolean {
        return this.minX + this.minY !== Infinity;
    }
    get isPositive(): boolean {
        return this.maxX > this.minX && this.maxY > this.minY;
    }
    get x(): number {
        return this.minX;
    }
    get y(): number {
        return this.minY;
    }
    get width(): number {
        return this.maxX - this.minX;
    }
    get height(): number {
        return this.maxY - this.minY;
    }
    get left(): number {
        return this.minX;
    }
    get right(): number {
        return this.maxX;
    }
    get top(): number {
        return this.minY;
    }
    get bottom(): number {
        return this.maxY;
    }
    get rectangle(): Rectangle {
        if (!this.isValid) return new Rectangle();
        return new Rectangle(this.minX, this.minY, this.width, this.height);
    }

    clear(): this {
        this.matrix = null;
        return this.set(Infinity, Infinity, -Infinity, -Infinity);
    }

    set(minX: number, minY: number, maxX: number, maxY: number): this {
        this.minX = minX;
        this.minY = minY;
        this.maxX = maxX;
        this.maxY = maxY;
        return this;
    }

    addPoint(x: number, y: number): void {
        if (x < this.minX) this.minX = x;
        if (y < this.minY) this.minY = y;
        if (x > this.maxX) this.maxX = x;
        if (y > this.maxY) this.maxY = y;
    }

    addFrame(x0: number, y0: number, x1: number, y1: number, matrix: Matrix | null | undefined = this.matrix): void {
        if (!matrix) {
            this.addPoint(x0, y0);
            this.addPoint(x1, y1);
            return;
        }
        const { a, b, c, d, tx, ty } = matrix;
        this.addPoint(a * x0 + c * y0 + tx, b * x0 + d * y0 + ty);
        this.addPoint(a * x1 + c * y0 + tx, b * x1 + d * y0 + ty);
        this.addPoint(a * x0 + c * y1 + tx, b * x0 + d * y1 + ty);
        this.addPoint(a * x1 + c * y1 + tx, b * x1 + d * y1 + ty);
    }

    addRect(rect: { x: number; y: number; width: number; height: number }, matrix?: Matrix | null): void {
        this.addFrame(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height, matrix);
    }

    addBounds(bounds: Bounds, matrix?: Matrix | null): void {
        if (bounds.isValid) this.addFrame(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, matrix);
    }

    addVertexData(vertices: ArrayLike<number>, begin: number, end: number, matrix?: Matrix | null): void {
        for (let i = begin; i < end; i += 2) {
            const x = vertices[i]!;
            const y = vertices[i + 1]!;
            if (matrix) {
                this.addPoint(matrix.a * x + matrix.c * y + matrix.tx, matrix.b * x + matrix.d * y + matrix.ty);
            } else {
                this.addPoint(x, y);
            }
        }
    }

    /** Keeps only what is also inside `mask`. */
    addBoundsMask(mask: Bounds): void {
        this.minX = Math.max(this.minX, mask.minX);
        this.minY = Math.max(this.minY, mask.minY);
        this.maxX = Math.min(this.maxX, mask.maxX);
        this.maxY = Math.min(this.maxY, mask.maxY);
    }

    applyMatrix(matrix: Matrix): void {
        const { minX, minY, maxX, maxY } = this;
        this.clear();
        this.addFrame(minX, minY, maxX, maxY, matrix);
    }

    pad(x: number, y = x): this {
        this.minX -= x;
        this.maxX += x;
        this.minY -= y;
        this.maxY += y;
        return this;
    }

    scale(x: number, y = x): this {
        this.minX *= x;
        this.minY *= y;
        this.maxX *= x;
        this.maxY *= y;
        return this;
    }

    containsPoint(x: number, y: number): boolean {
        return this.minX <= x && this.minY <= y && this.maxX >= x && this.maxY >= y;
    }

    copyFrom(b: Bounds): this {
        return this.set(b.minX, b.minY, b.maxX, b.maxY);
    }

    clone(): Bounds {
        return new Bounds(this.minX, this.minY, this.maxX, this.maxY);
    }
}
