import { Point, type PointData } from './Point.js';

/** x' = a·x + c·y + tx, y' = b·x + d·y + ty */
export class Matrix {
    constructor(
        public a = 1,
        public b = 0,
        public c = 0,
        public d = 1,
        public tx = 0,
        public ty = 0,
    ) {}

    set(a: number, b: number, c: number, d: number, tx: number, ty: number): this {
        this.a = a;
        this.b = b;
        this.c = c;
        this.d = d;
        this.tx = tx;
        this.ty = ty;
        return this;
    }

    identity(): this {
        return this.set(1, 0, 0, 1, 0, 0);
    }

    isIdentity(): boolean {
        return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.tx === 0 && this.ty === 0;
    }

    copyFrom(m: Matrix): this {
        return this.set(m.a, m.b, m.c, m.d, m.tx, m.ty);
    }

    copyTo(m: Matrix): Matrix {
        return m.copyFrom(this);
    }

    clone(): Matrix {
        return new Matrix(this.a, this.b, this.c, this.d, this.tx, this.ty);
    }

    equals(m: Matrix): boolean {
        return (
            m.a === this.a && m.b === this.b && m.c === this.c && m.d === this.d && m.tx === this.tx && m.ty === this.ty
        );
    }

    apply<P extends PointData = Point>(pos: PointData, out?: P): P {
        const { x, y } = pos;
        const target = (out ?? new Point()) as P;
        target.x = this.a * x + this.c * y + this.tx;
        target.y = this.b * x + this.d * y + this.ty;
        return target;
    }

    applyInverse<P extends PointData = Point>(pos: PointData, out?: P): P {
        const { a, b, c, d, tx, ty } = this;
        const id = 1 / (a * d - c * b);
        const x = pos.x - tx;
        const y = pos.y - ty;
        const target = (out ?? new Point()) as P;
        target.x = (d * x - c * y) * id;
        target.y = (a * y - b * x) * id;
        return target;
    }

    translate(x: number, y: number): this {
        this.tx += x;
        this.ty += y;
        return this;
    }

    scale(x: number, y: number): this {
        this.a *= x;
        this.b *= y;
        this.c *= x;
        this.d *= y;
        this.tx *= x;
        this.ty *= y;
        return this;
    }

    rotate(angle: number): this {
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const { a, b, c, d, tx, ty } = this;
        return this.set(
            a * cos - b * sin,
            a * sin + b * cos,
            c * cos - d * sin,
            c * sin + d * cos,
            tx * cos - ty * sin,
            tx * sin + ty * cos,
        );
    }

    /** this = first, then second: a point goes through `second` and then `first`. */
    appendFrom(second: Matrix, first: Matrix): this {
        const { a, b, c, d, tx, ty } = second;
        return this.set(
            a * first.a + b * first.c,
            a * first.b + b * first.d,
            c * first.a + d * first.c,
            c * first.b + d * first.d,
            tx * first.a + ty * first.c + first.tx,
            tx * first.b + ty * first.d + first.ty,
        );
    }

    append(m: Matrix): this {
        return this.appendFrom(m, this);
    }

    prepend(m: Matrix): this {
        return this.appendFrom(this, m);
    }

    invert(): this {
        const { a, b, c, d, tx, ty } = this;
        const n = a * d - b * c;
        return this.set(d / n, -b / n, -c / n, a / n, (c * ty - d * tx) / n, -(a * ty - b * tx) / n);
    }

    setTransform(
        x: number,
        y: number,
        pivotX: number,
        pivotY: number,
        scaleX: number,
        scaleY: number,
        rotation: number,
        skewX: number,
        skewY: number,
    ): this {
        this.a = Math.cos(rotation + skewY) * scaleX;
        this.b = Math.sin(rotation + skewY) * scaleX;
        this.c = -Math.sin(rotation - skewX) * scaleY;
        this.d = Math.cos(rotation - skewX) * scaleY;
        this.tx = x - (pivotX * this.a + pivotY * this.c);
        this.ty = y - (pivotX * this.b + pivotY * this.d);
        return this;
    }

    /** Sets the position, scale, rotation and skew that make this matrix. */
    decompose<
        T extends {
            position: { set(x: number, y: number): unknown };
            scale: { set(x: number, y: number): unknown };
            skew: { set(x: number, y: number): unknown };
            pivot: PointData;
            rotation: number;
        },
    >(target: T): T {
        const { a, b, c, d, tx, ty } = this;
        const pivot = target.pivot;
        const skewX = -Math.atan2(-c, d);
        const skewY = Math.atan2(b, a);
        const delta = Math.abs(skewX + skewY);
        if (delta < 0.00001 || Math.abs(Math.PI * 2 - delta) < 0.00001) {
            target.rotation = skewY;
            target.skew.set(0, 0);
        } else {
            target.rotation = 0;
            target.skew.set(skewX, skewY);
        }
        target.scale.set(Math.sqrt(a * a + b * b), Math.sqrt(c * c + d * d));
        target.position.set(tx + pivot.x * a + pivot.y * c, ty + pivot.x * b + pivot.y * d);
        return target;
    }

    toArray(transpose = false): Float32Array {
        const { a, b, c, d, tx, ty } = this;
        return new Float32Array(transpose ? [a, b, 0, c, d, 0, tx, ty, 1] : [a, c, tx, b, d, ty, 0, 0, 1]);
    }

    static get IDENTITY(): Matrix {
        return identity.identity();
    }

    static get shared(): Matrix {
        return shared.identity();
    }
}

const identity = new Matrix();
const shared = new Matrix();
