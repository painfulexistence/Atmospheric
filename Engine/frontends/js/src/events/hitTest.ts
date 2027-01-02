import { Point, type PointData } from '../maths/Point.js';
import type { Container, EventMode } from '../scene/Container.js';

const listens = (mode: EventMode): boolean => mode === 'static' || mode === 'dynamic';

/**
 * Who is under the point: the frontmost container that listens, and those around
 * it, innermost first. An empty list is something that hides what is behind it
 * without listening itself; null is nothing at all.
 */
function search(container: Container, mode: EventMode, point: PointData): Container[] | null {
    if (!container.visible || !container.renderable || container._maskUses > 0) return null;
    if (container.eventMode === 'none') return null;
    if (container.eventMode === 'passive' && !container.interactiveChildren) return null;

    const local = container.localTransform.applyInverse(point, new Point());
    if (container.hitArea && !container.hitArea.contains(local.x, local.y)) return null;
    if (container.mask && isMaskedAway(container, local)) return null;

    if (container.interactiveChildren) {
        if (container.sortableChildren) container.sortChildren();
        for (let i = container.children.length - 1; i >= 0; i--) {
            const child: Container = container.children[i];
            const hit = search(child, listens(mode) ? mode : child.eventMode, local);
            if (!hit) continue;
            // Gone from the scene while the events were on their way.
            if (hit.length > 0 && !hit[hit.length - 1]!.parent) continue;
            if (hit.length > 0 || container.interactive) hit.push(container);
            return hit;
        }
    }
    if (listens(mode) && (container.hitArea || container.containsPoint(local))) {
        return container.interactive ? [container] : [];
    }
    return null;
}

function isMaskedAway(container: Container, local: PointData): boolean {
    const mask = container.mask!;
    const onStage = container.worldTransform.apply(local);
    return contains(mask, mask.worldTransform.applyInverse(onStage)) === container._inverseMask;
}

function contains(container: Container, point: PointData): boolean {
    if (container.containsPoint(point)) return true;
    return container.children.some(
        (child: Container) => child.visible && contains(child, child.localTransform.applyInverse(point)),
    );
}

/** From the stage to whatever is under the point, or null. */
export function hitTest(stage: Container, point: PointData): Container[] | null {
    const hit = search(stage, stage.eventMode, point);
    return hit?.length ? pathTo(hit[0]!) : null;
}

export function pathTo(container: Container): Container[] {
    const path: Container[] = [];
    for (let at: Container | null = container; at; at = at.parent) path.unshift(at);
    return path;
}
