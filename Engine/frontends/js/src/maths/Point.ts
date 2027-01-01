export interface PointData {
    x: number;
    y: number;
}

export class Point implements PointData {
    constructor(
        public x = 0,
        public y = 0,
    ) {}

    set(x = 0, y = x): this {
        this.x = x;
        this.y = y;
        return this;
    }

    copyFrom(p: PointData): this {
        return this.set(p.x, p.y);
    }

    copyTo<T extends { set(x: number, y: number): unknown }>(p: T): T {
        p.set(this.x, this.y);
        return p;
    }

    clone(): Point {
        return new Point(this.x, this.y);
    }

    equals(p: PointData): boolean {
        return p.x === this.x && p.y === this.y;
    }

    static get shared(): Point {
        return shared.set(0, 0);
    }
}

const shared = new Point();

/** A point that tells its owner when it changes: a container's position, scale… */
export class ObservablePoint implements PointData {
    _x: number;
    _y: number;
    private readonly onChange: () => void;

    constructor(onChange: () => void, x = 0, y = 0) {
        this.onChange = onChange;
        this._x = x;
        this._y = y;
    }

    get x(): number {
        return this._x;
    }
    set x(value: number) {
        if (this._x === value) return;
        this._x = value;
        this.onChange();
    }

    get y(): number {
        return this._y;
    }
    set y(value: number) {
        if (this._y === value) return;
        this._y = value;
        this.onChange();
    }

    set(x = 0, y = x): this {
        if (this._x !== x || this._y !== y) {
            this._x = x;
            this._y = y;
            this.onChange();
        }
        return this;
    }

    copyFrom(p: PointData): this {
        return this.set(p.x, p.y);
    }

    copyTo<T extends { set(x: number, y: number): unknown }>(p: T): T {
        p.set(this._x, this._y);
        return p;
    }

    clone(): Point {
        return new Point(this._x, this._y);
    }

    equals(p: PointData): boolean {
        return p.x === this._x && p.y === this._y;
    }
}
