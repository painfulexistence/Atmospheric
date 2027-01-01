import type { Point, PointData } from '../maths/Point.js';
import { Container } from '../scene/Container.js';
import { FederatedEvent, FederatedMouseEvent, FederatedPointerEvent, FederatedWheelEvent } from './FederatedEvent.js';
import { hitTest, pathTo } from './hitTest.js';

const DOUBLE_CLICK_MS = 200;
/** How often a pointer that rests is looked at again, for containers that move under it: every ten frames. */
const DYNAMIC_INTERVAL_MS = 1000 / 6;

interface Tracked {
    /** What is under the pointer, from the stage down. */
    over: Container[];
    pressed: Map<number, Container[]>;
    click: { target: Container; time: number; count: number } | null;
}

/** Turns the browser's pointer events on the canvas into events on containers. */
export class EventSystem {
    autoPreventDefault = true;
    /** The pointer's last place on the stage. */
    readonly pointer = { global: null as Point | null };
    readonly features = { move: true, globalMove: true, click: true, wheel: true };
    readonly cursorStyles: Record<string, string | ((mode: string) => void) | Partial<CSSStyleDeclaration>> = {
        default: 'inherit',
        pointer: 'pointer',
    };
    domElement: HTMLElement;

    private root = new Container();
    private readonly pointers = new Map<number, Tracked>();
    private cursor = 'default';
    private resting: PointerEvent | null = null;
    private restedFor = 0;
    private readonly listeners: [EventTarget, string, EventListener][] = [];

    constructor(
        canvas: HTMLCanvasElement,
        private readonly toStage: (client: PointData, out: Point) => void,
    ) {
        this.domElement = canvas;
        canvas.style.touchAction = 'none';
        const listen = (target: EventTarget, type: string, handler: (event: never) => void): void => {
            const listener = handler.bind(this) as EventListener;
            target.addEventListener(type, listener, type === 'wheel' ? { passive: false, capture: true } : true);
            this.listeners.push([target, type, listener]);
        };
        listen(canvas, 'pointerdown', this.onDown);
        listen(canvas, 'pointerleave', this.onLeave);
        listen(canvas, 'wheel', this.onWheel);
        // A drag may leave the canvas, and the button be let go anywhere.
        listen(globalThis, 'pointermove', this.onMove);
        listen(globalThis, 'pointerup', this.onUp);
        listen(globalThis, 'pointercancel', this.onCancel);
    }

    destroy(): void {
        for (const [target, type, listener] of this.listeners) target.removeEventListener(type, listener, true);
        this.listeners.length = 0;
        this.domElement.style.cursor = '';
        this.pointers.clear();
    }

    /** What to look for hits in: the stage that was drawn last. */
    setRoot(stage: Container): void {
        this.root = stage;
    }

    hitTest(x: number, y: number): Container | null {
        const path = hitTest(this.root, { x, y });
        return path ? path[path.length - 1]! : null;
    }

    /** Called every frame. */
    update(deltaMS: number): void {
        this.restedFor += deltaMS;
        if (!this.resting || this.restedFor < DYNAMIC_INTERVAL_MS) return;
        this.restedFor = 0;
        const event = this.place(new FederatedPointerEvent(this.resting));
        const path = hitTest(this.root, event.global);
        const last = this.track(event.pointerId).over;
        const isDynamic = (list: Container[] | null): boolean => !!list?.some((c) => c.eventMode === 'dynamic');
        if (isDynamic(path) || isDynamic(last)) this.move(event, path);
    }

    private track(id: number): Tracked {
        let tracked = this.pointers.get(id);
        if (!tracked) {
            tracked = { over: [], pressed: new Map(), click: null };
            this.pointers.set(id, tracked);
        }
        return tracked;
    }

    private place<E extends FederatedMouseEvent>(event: E): E {
        this.toStage(event.client, event.global);
        this.pointer.global = event.global;
        return event;
    }

    private isOnCanvas(event: Event): boolean {
        return event.composedPath()[0] === this.domElement;
    }

    /** `pointerdown`, and `mousedown` or `touchstart` with it. */
    private notify(path: Container[], event: FederatedPointerEvent, pointer: string, mouse: string, touch: string): void {
        this.dispatch(path, event, pointer);
        this.dispatch(path, event, event.pointerType === 'touch' ? touch : mouse);
    }

    private onDown(native: PointerEvent): void {
        if (this.autoPreventDefault && native.pointerType === 'touch' && native.cancelable) native.preventDefault();
        this.resting = native.pointerType === 'touch' ? null : native;
        const event = this.place(new FederatedPointerEvent(native));
        const path = hitTest(this.root, event.global);
        // A finger arrives and presses at once.
        if (native.pointerType === 'touch') this.changeOver(event, path ?? []);
        this.track(event.pointerId).pressed.set(event.button, path ?? []);
        if (!path) return;
        this.notify(path, event, 'pointerdown', event.button === 2 ? 'rightdown' : 'mousedown', 'touchstart');
    }

    private onMove(native: PointerEvent): void {
        if (!this.features.move) return;
        const onCanvas = this.isOnCanvas(native);
        if (!onCanvas && !this.pointers.get(native.pointerId)?.pressed.size) return;
        this.resting = native.pointerType === 'touch' ? null : native;
        this.restedFor = 0;
        const event = this.place(new FederatedPointerEvent(native));
        this.move(event, hitTest(this.root, event.global));
    }

    private move(event: FederatedPointerEvent, path: Container[] | null): void {
        this.changeOver(event, path ?? []);
        if (path) this.notify(path, event, 'pointermove', 'mousemove', 'touchmove');
        if (this.features.globalMove) {
            const everyone = listeners(this.root);
            for (const container of everyone) {
                const way = pathTo(container);
                event.target = container;
                event.path = way;
                event.propagationStopped = event.propagationImmediatelyStopped = false;
                this.call(container, event, 'globalpointermove');
                this.call(container, event, event.pointerType === 'touch' ? 'globaltouchmove' : 'globalmousemove');
            }
        }
        if (event.pointerType !== 'touch') this.setCursor(path?.[path.length - 1]?.cursor ?? 'default');
    }

    private onUp(native: PointerEvent): void {
        const tracked = this.pointers.get(native.pointerId);
        const pressed = tracked?.pressed.get(native.button);
        const onCanvas = this.isOnCanvas(native);
        if (!tracked || (!onCanvas && !pressed)) return;
        tracked.pressed.delete(native.button);

        const event = this.place(new FederatedPointerEvent(native));
        const right = event.button === 2;
        const path = onCanvas ? hitTest(this.root, event.global) : null;
        if (path) this.notify(path, event, 'pointerup', right ? 'rightup' : 'mouseup', 'touchend');

        // Whoever was pressed and is no longer under the pointer still hears of it.
        const start = (pressed ?? []).filter((container) => isOn(container, this.root));
        const outside = start.filter((container) => !path?.includes(container));
        for (let i = outside.length - 1; i >= 0; i--) {
            event.target = outside[outside.length - 1]!;
            event.path = start;
            this.call(outside[i]!, event, 'pointerupoutside');
            const mouse = right ? 'rightupoutside' : 'mouseupoutside';
            this.call(outside[i]!, event, event.pointerType === 'touch' ? 'touchendoutside' : mouse);
        }

        // A click is a press and a release on the same container, or on one that holds both.
        const common = this.features.click ? start.filter((container) => path?.includes(container)) : [];
        const target = common[common.length - 1];
        if (target) {
            const last = tracked.click;
            const again = last?.target === target && event.timeStamp - last.time < DOUBLE_CLICK_MS;
            tracked.click = { target, time: event.timeStamp, count: again ? last!.count + 1 : 1 };
            event.detail = tracked.click.count;
            const mouse = right ? 'rightclick' : 'click';
            this.dispatch(common, event, event.pointerType === 'touch' ? 'tap' : mouse);
            this.dispatch(common, event, 'pointertap');
        }
        if (native.pointerType === 'touch') {
            this.changeOver(event, []);
            this.pointers.delete(native.pointerId);
        }
    }

    private onCancel(native: PointerEvent): void {
        const tracked = this.pointers.get(native.pointerId);
        if (!tracked) return;
        const event = this.place(new FederatedPointerEvent(native));
        for (const path of tracked.pressed.values()) {
            if (path.length) this.notify(path, event, 'pointercancel', 'mouseupoutside', 'touchcancel');
        }
        this.changeOver(event, []);
        this.pointers.delete(native.pointerId);
    }

    private onLeave(native: PointerEvent): void {
        if (native.pointerType === 'touch') return;
        this.resting = null;
        this.changeOver(this.place(new FederatedPointerEvent(native)), []);
        this.setCursor('default');
    }

    private onWheel(native: WheelEvent): void {
        if (!this.features.wheel) return;
        const event = this.place(new FederatedWheelEvent(native));
        const path = hitTest(this.root, event.global);
        if (path) this.dispatch(path, event, 'wheel');
    }

    private changeOver(event: FederatedPointerEvent, path: Container[]): void {
        const tracked = this.track(event.pointerId);
        const before = tracked.over.filter((container) => isOn(container, this.root));
        tracked.over = path;
        const from = before[before.length - 1];
        const to = path[path.length - 1];
        if (from === to) return;
        const touch = event.pointerType === 'touch';

        if (from) {
            this.dispatch(before, event, 'pointerout');
            if (!touch) this.dispatch(before, event, 'mouseout');
            for (const container of before.filter((c) => !path.includes(c)).reverse()) {
                event.target = container;
                this.call(container, event, 'pointerleave');
                if (!touch) this.call(container, event, 'mouseleave');
            }
        }
        if (to) {
            this.dispatch(path, event, 'pointerover');
            if (!touch) this.dispatch(path, event, 'mouseover');
            for (const container of path.filter((c) => !before.includes(c))) {
                event.target = container;
                this.call(container, event, 'pointerenter');
                if (!touch) this.call(container, event, 'mouseenter');
            }
        }
    }

    /** Down to the target, then back up. */
    private dispatch(path: Container[], event: FederatedEvent, type: string): void {
        const target = path[path.length - 1];
        if (!target) return;
        event.target = target;
        event.path = path;
        event.propagationStopped = event.propagationImmediatelyStopped = false;
        event.eventPhase = event.CAPTURING_PHASE;
        for (let i = 0; i < path.length - 1 && !event.propagationStopped; i++) {
            this.call(path[i]!, event, type, `${type}capture`);
        }
        event.eventPhase = event.AT_TARGET;
        if (!event.propagationStopped) this.call(target, event, type, `${type}capture`);
        if (!event.propagationImmediatelyStopped) this.call(target, event, type);
        event.eventPhase = event.BUBBLING_PHASE;
        for (let i = path.length - 2; i >= 0 && !event.propagationStopped; i--) this.call(path[i]!, event, type);
    }

    /** Only containers that listen for events hear them; `key` is the listeners' name when it differs. */
    private call(container: Container, event: FederatedEvent, type: string, key = type): void {
        if (!container.interactive) return;
        event.type = type;
        event.currentTarget = container;
        if (key === type) {
            const handler = (container as unknown as Record<string, unknown>)[`on${type}`];
            if (typeof handler === 'function') handler.call(container, event);
            if (event.propagationImmediatelyStopped) return;
        }
        container.emit(key, event);
    }

    setCursor(mode: string): void {
        if (mode === this.cursor) return;
        this.cursor = mode;
        const style = this.cursorStyles[mode] ?? mode;
        if (typeof style === 'function') style(mode);
        else if (typeof style === 'string') this.domElement.style.cursor = style;
        else Object.assign(this.domElement.style, style);
    }
}

function isOn(container: Container, root: Container): boolean {
    for (let at: Container | null = container; at; at = at.parent) if (at === root) return true;
    return false;
}

/** Every container that wants to hear of moves anywhere. */
function listeners(container: Container, out: Container[] = []): Container[] {
    if (!container.visible || container.eventMode === 'none') return out;
    if (container.interactiveChildren) for (const child of container.children) listeners(child, out);
    if (container.interactive) out.push(container);
    return out;
}
