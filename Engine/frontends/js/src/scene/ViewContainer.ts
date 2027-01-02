import type { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { ObservablePoint, PointData } from '../maths/Point.js';
import { Recorder } from '../renderer/Recorder.js';
import type { Renderer } from '../renderer/Renderer.js';
import { Container } from './Container.js';
import { ExtraPoint } from './NodePoint.js';
import { ANCHOR_X, ROUNDS_PIXELS, setBit, setStale } from './nodes.js';

/** A container that draws something itself. */
export abstract class ViewContainer extends Container {
    private _roundPixels = false;

    constructor() {
        super();
        setStale(this._id);
    }

    /** Draw on whole pixels, for pixel art that must not blur while it moves. */
    get roundPixels(): boolean {
        return this._roundPixels;
    }
    set roundPixels(value: boolean) {
        this._roundPixels = value;
        setBit(this._id, ROUNDS_PIXELS, value);
    }

    /** Has the engine ask again what this shows, when it is next drawn. */
    _stale(): void {
        setStale(this._id);
    }

    /** Puts down in this container's row what it shows: here, whatever `drawSelf` draws. */
    _describe(renderer: Renderer): void {
        Recorder.record(renderer, this._id, this, (list, world) => this.drawSelf(list, world, 0xffffff, 1, 'normal'));
    }

    /** The box around what this draws, in its own space. */
    abstract get bounds(): Bounds;

    protected override addOwnBounds(out: Bounds, matrix: Matrix | null): void {
        out.addBounds(this.bounds, matrix);
    }

    override containsPoint(point: PointData): boolean {
        const { minX, minY, maxX, maxY } = this.bounds;
        return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
    }

    /** Used as a mask, this covers the box it draws in; a Graphics knows better. */
    maskPieces(): number[][] {
        const { minX, minY, maxX, maxY, isPositive } = this.bounds;
        return isPositive ? [[minX, minY, maxX, minY, maxX, maxY, minX, maxY]] : [];
    }
}

/** A view with an anchor: the point of it that sits at its position, 0 to 1. */
export abstract class AnchoredView extends ViewContainer {
    protected readonly _anchor: ObservablePoint = new ExtraPoint(this, ANCHOR_X, () => this.onViewChange());

    protected onViewChange(): void {}

    get anchor(): ObservablePoint {
        return this._anchor;
    }
    set anchor(value: PointData | number) {
        if (typeof value === 'number') this._anchor.set(value);
        else this._anchor.copyFrom(value);
    }
}

