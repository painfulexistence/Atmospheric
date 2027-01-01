import type { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import { ObservablePoint, type PointData } from '../maths/Point.js';
import { Container } from './Container.js';

/** A container that draws something itself. */
export abstract class ViewContainer extends Container {
    /** Draw on whole pixels, for pixel art that must not blur while it moves. */
    roundPixels = false;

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
    protected readonly _anchor = new ObservablePoint(() => this.onViewChange());

    protected onViewChange(): void {}

    get anchor(): ObservablePoint {
        return this._anchor;
    }
    set anchor(value: PointData | number) {
        if (typeof value === 'number') this._anchor.set(value);
        else this._anchor.copyFrom(value);
    }
}

