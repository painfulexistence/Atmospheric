import { Point, type PointData } from '../maths/Point.js';
import type { Container } from '../scene/Container.js';

/** A browser event on its way through the scene. */
export class FederatedEvent<N extends Event = Event> {
    type = '';
    target!: Container;
    currentTarget!: Container;
    /** From the stage down to the target. */
    path: Container[] = [];
    eventPhase = 0;
    bubbles = true;
    propagationStopped = false;
    propagationImmediatelyStopped = false;
    readonly timeStamp: number;
    readonly NONE = 0;
    readonly CAPTURING_PHASE = 1;
    readonly AT_TARGET = 2;
    readonly BUBBLING_PHASE = 3;

    constructor(readonly nativeEvent: N) {
        this.timeStamp = nativeEvent.timeStamp;
    }

    get originalEvent(): N {
        return this.nativeEvent;
    }
    get defaultPrevented(): boolean {
        return this.nativeEvent.defaultPrevented;
    }
    composedPath(): Container[] {
        return this.path;
    }
    preventDefault(): void {
        if (this.nativeEvent.cancelable) this.nativeEvent.preventDefault();
    }
    stopPropagation(): void {
        this.propagationStopped = true;
    }
    stopImmediatePropagation(): void {
        this.propagationStopped = true;
        this.propagationImmediatelyStopped = true;
    }
}

export class FederatedMouseEvent<N extends MouseEvent = MouseEvent> extends FederatedEvent<N> {
    /** Where on the stage. */
    global = new Point();
    readonly client: Point;
    readonly movement: Point;
    readonly button: number;
    readonly buttons: number;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    /** How many clicks in a row. */
    detail = 0;

    constructor(nativeEvent: N) {
        super(nativeEvent);
        this.client = new Point(nativeEvent.clientX, nativeEvent.clientY);
        this.movement = new Point(nativeEvent.movementX, nativeEvent.movementY);
        this.button = nativeEvent.button;
        this.buttons = nativeEvent.buttons;
        this.altKey = nativeEvent.altKey;
        this.ctrlKey = nativeEvent.ctrlKey;
        this.metaKey = nativeEvent.metaKey;
        this.shiftKey = nativeEvent.shiftKey;
    }

    /** From when the position was in `event.data`. */
    get data(): this {
        return this;
    }
    get screen(): Point {
        return this.global;
    }
    get globalX(): number {
        return this.global.x;
    }
    get globalY(): number {
        return this.global.y;
    }
    get screenX(): number {
        return this.global.x;
    }
    get screenY(): number {
        return this.global.y;
    }
    get x(): number {
        return this.client.x;
    }
    get y(): number {
        return this.client.y;
    }
    get clientX(): number {
        return this.client.x;
    }
    get clientY(): number {
        return this.client.y;
    }
    get movementX(): number {
        return this.movement.x;
    }
    get movementY(): number {
        return this.movement.y;
    }

    getLocalPosition<P extends PointData = Point>(container: Container, point?: P, global?: PointData): P {
        return container.worldTransform.applyInverse(global ?? this.global, point);
    }

    getModifierState(key: string): boolean {
        return this.nativeEvent.getModifierState(key);
    }
}

export class FederatedPointerEvent extends FederatedMouseEvent<PointerEvent> {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;
    readonly pressure: number;
    readonly width: number;
    readonly height: number;

    constructor(nativeEvent: PointerEvent) {
        super(nativeEvent);
        this.pointerId = nativeEvent.pointerId;
        this.pointerType = nativeEvent.pointerType;
        this.isPrimary = nativeEvent.isPrimary;
        this.pressure = nativeEvent.pressure;
        this.width = nativeEvent.width;
        this.height = nativeEvent.height;
    }

    getCoalescedEvents(): this[] {
        return [this];
    }
}

export class FederatedWheelEvent extends FederatedMouseEvent<WheelEvent> {
    readonly deltaX: number;
    readonly deltaY: number;
    readonly deltaZ: number;
    readonly deltaMode: number;

    constructor(nativeEvent: WheelEvent) {
        super(nativeEvent);
        this.deltaX = nativeEvent.deltaX;
        this.deltaY = nativeEvent.deltaY;
        this.deltaZ = nativeEvent.deltaZ;
        this.deltaMode = nativeEvent.deltaMode;
    }
}
