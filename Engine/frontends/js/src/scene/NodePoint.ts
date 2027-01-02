import { type ObservablePoint, Point, type PointData } from '../maths/Point.js';
import { EXTRA, PLACE, extra, place, setExtra, touch } from './nodes.js';

interface Owner {
    readonly _id: number;
}

/** Two numbers in the row of a container: its position, its scale… An ObservablePoint without a memory of its own. */
abstract class NodePoint implements ObservablePoint {
    constructor(
        protected readonly owner: Owner,
        protected readonly field: number,
    ) {}

    abstract get _x(): number;
    abstract get _y(): number;
    abstract set(x?: number, y?: number): this;
    _onChange(): void {
        touch(this.owner._id);
    }

    get x(): number {
        return this._x;
    }
    set x(value: number) {
        this.set(value, this._y);
    }
    get y(): number {
        return this._y;
    }
    set y(value: number) {
        this.set(this._x, value);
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

export class PlacePoint extends NodePoint {
    get _x(): number {
        return place[this.owner._id * PLACE + this.field]!;
    }
    get _y(): number {
        return place[this.owner._id * PLACE + this.field + 1]!;
    }
    set(x = 0, y = x): this {
        const { _id: id } = this.owner;
        const at = id * PLACE + this.field;
        if (place[at] === x && place[at + 1] === y) return this;
        place[at] = x;
        place[at + 1] = y;
        touch(id);
        return this;
    }
}

export class ExtraPoint extends NodePoint {
    constructor(
        owner: Owner,
        field: number,
        /** Told after every change. */
        private readonly changed?: () => void,
    ) {
        super(owner, field);
    }

    get _x(): number {
        return extra[this.owner._id * EXTRA + this.field]!;
    }
    get _y(): number {
        return extra[this.owner._id * EXTRA + this.field + 1]!;
    }
    set(x = 0, y = x): this {
        if (this._x === x && this._y === y) return this;
        const { _id: id } = this.owner;
        setExtra(id, this.field, x);
        setExtra(id, this.field + 1, y);
        this.changed?.();
        return this;
    }
}
