import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource, multiplyColors } from '../Color.js';
import type { FederatedPointerEvent, FederatedWheelEvent } from '../events/FederatedEvent.js';
import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import { ObservablePoint, Point, type PointData } from '../maths/Point.js';
import type { Rectangle } from '../maths/shapes.js';
import type { Filter } from '../filters/Filter.js';
import { isShaderBlendMode } from '../filters/BlendModeFilter.js';
import { MaskFilter } from '../filters/MaskFilter.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { State } from '../renderer/State.js';
import { RenderTexture } from '../textures/RenderTexture.js';
import type { ScaleMode } from '../textures/TextureStyle.js';
import { uid } from '../utils.js';
import type { Sprite } from './Sprite.js';

export type BlendMode = 'inherit' | 'normal' | 'add' | 'multiply' | 'screen' | 'none' | (string & {});
export type EventMode = 'none' | 'passive' | 'auto' | 'static' | 'dynamic';
export type Cursor = string;
export type DestroyOptions =
    | boolean
    | { children?: boolean; texture?: boolean; textureSource?: boolean; context?: boolean; style?: boolean };

export interface IHitArea {
    contains(x: number, y: number): boolean;
}

export type PointerEventName =
    | 'pointerdown'
    | 'pointerup'
    | 'pointerupoutside'
    | 'pointermove'
    | 'globalpointermove'
    | 'pointertap'
    | 'pointerover'
    | 'pointerout'
    | 'pointerenter'
    | 'pointerleave'
    | 'pointercancel'
    | 'mousedown'
    | 'mouseup'
    | 'mouseupoutside'
    | 'mousemove'
    | 'globalmousemove'
    | 'click'
    | 'mouseover'
    | 'mouseout'
    | 'mouseenter'
    | 'mouseleave'
    | 'rightdown'
    | 'rightup'
    | 'rightupoutside'
    | 'rightclick'
    | 'touchstart'
    | 'touchend'
    | 'touchendoutside'
    | 'touchmove'
    | 'globaltouchmove'
    | 'touchcancel'
    | 'tap';

type PointerHandlers = {
    [K in PointerEventName as `on${K}`]?: ((event: FederatedPointerEvent) => void) | null;
} & { onwheel?: ((event: FederatedWheelEvent) => void) | null };

export type ContainerEvents = {
    [K in PointerEventName | `${PointerEventName}capture`]: [event: FederatedPointerEvent];
} & {
    wheel: [event: FederatedWheelEvent];
    added: [container: Container];
    removed: [container: Container];
    childAdded: [child: Container, container: Container, index: number];
    childRemoved: [child: Container, container: Container, index: number];
    destroyed: [container: Container];
    visibleChanged: [visible: boolean];
    // biome-ignore lint/suspicious/noExplicitAny: games send events of their own through containers.
    [event: string]: any[];
};

/** What the settings of a container may be given as: `new Container({ x: 10, label: 'hud' })`. */
export interface ContainerOptions<C extends Container = Container> extends PointerHandlers {
    children?: C[];
    parent?: Container;
    label?: string | null;
    x?: number;
    y?: number;
    position?: PointData;
    scale?: PointData | number;
    pivot?: PointData | number;
    origin?: PointData | number;
    skew?: PointData;
    rotation?: number;
    angle?: number;
    width?: number;
    height?: number;
    alpha?: number;
    tint?: ColorSource;
    visible?: boolean;
    renderable?: boolean;
    blendMode?: BlendMode;
    mask?: Mask;
    zIndex?: number;
    sortableChildren?: boolean;
    eventMode?: EventMode;
    interactive?: boolean;
    interactiveChildren?: boolean;
    cursor?: Cursor | null;
    hitArea?: IHitArea | null;
    boundsArea?: Rectangle;
    isRenderGroup?: boolean;
    cullable?: boolean;
    cullArea?: Rectangle;
    filters?: Filter | readonly Filter[] | null;
    filterArea?: Rectangle;
    onRender?: ((renderer: unknown) => void) | null;
}

export type Mask = Container | null;
export interface MaskOptions {
    mask: Mask;
    inverse?: boolean;
    /** What of a Sprite used as a mask decides how much is shown: how bright it is, or how opaque. */
    channel?: 'red' | 'alpha';
}

export interface CacheAsTextureOptions {
    resolution?: number;
    antialias?: boolean;
    scaleMode?: ScaleMode;
}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: the on… handlers are plain properties read by the event system.
export interface Container<C extends Container = any> extends PointerHandlers {}

/** A branch of the scene: it moves, fades, tints and masks everything inside it. */
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: see above.
// biome-ignore lint/suspicious/noExplicitAny: a container holds any kind of child unless told otherwise, as in PixiJS.
export class Container<C extends Container = any> extends EventEmitter<ContainerEvents> {
    /** What `sortableChildren` starts as. */
    static defaultSortableChildren = false;

    readonly uid = uid();
    label: string | null = null;
    parent: Container | null = null;
    children: C[] = [];
    destroyed = false;

    renderable = true;
    sortableChildren = Container.defaultSortableChildren;
    sortDirty = false;
    blendMode: BlendMode = 'inherit';
    eventMode: EventMode = 'passive';
    interactiveChildren = true;
    cursor?: Cursor | null;
    hitArea?: IHitArea | null;
    boundsArea?: Rectangle;
    cullable = false;
    cullArea?: Rectangle;
    cullableChildren = true;
    onRender: ((renderer: unknown) => void) | null = null;

    private _position?: ObservablePoint;
    private _scale = new ObservablePoint(() => this.touch(), 1, 1);
    private _pivot = new ObservablePoint(() => this.touch());
    private _skew = new ObservablePoint(() => this.touch());
    private _origin = new ObservablePoint(() => this.touch());
    private _rotation = 0;
    private _x = 0;
    private _y = 0;
    private _alpha = 1;
    private _tint = 0xffffff;
    private _visible = true;
    private _zIndex = 0;
    private _mask: Mask = null;
    private _maskInverse = false;
    /** How many containers use this one as their mask: a mask is not drawn itself. */
    _maskUses = 0;
    private _maskChannel: 'red' | 'alpha' = 'red';
    private _maskFilter: MaskFilter | null = null;
    private _filters: readonly Filter[] = [];
    /** What `filters` run over, in this container's own space; its bounds when left out. */
    filterArea?: Rectangle;
    private _cache: { options: CacheAsTextureOptions; picture: RenderTexture | null; bounds: Bounds } | null = null;

    private readonly _local = new Matrix();
    private _localDirty = false;
    private readonly _world = new Matrix();
    /** From here to the canvas pixels of the frame being drawn. */
    private readonly _frame = new Matrix();

    constructor(options: ContainerOptions<C> = {}) {
        super();
        applyOptions(this, options);
    }

    private touch(): void {
        this._localDirty = true;
    }

    // ── Children ──────────────────────────────────────────────────────────

    addChild<U extends C[]>(...children: U): U[0] {
        for (const child of children) this.insert(child, this.children.length);
        return children[0]!;
    }

    addChildAt<U extends C>(child: U, index: number): U {
        if (index < 0 || index > this.children.length) {
            throw new Error(`${child}addChildAt: The index ${index} supplied is out of bounds ${this.children.length}`);
        }
        this.insert(child, index);
        return child;
    }

    private insert(child: C, index: number): void {
        if ((child as Container) === this) throw new Error('A container cannot hold itself');
        if (child.parent === this) {
            const from = this.children.indexOf(child);
            this.children.splice(from, 1);
            this.children.splice(Math.min(index, this.children.length), 0, child);
            this.sortDirty ||= this.sortableChildren;
            return;
        }
        child.parent?.removeChild(child);
        this.children.splice(index, 0, child);
        child.parent = this;
        this.sortDirty ||= this.sortableChildren || child.zIndex !== 0;
        if (child.zIndex !== 0) this.sortableChildren = true;
        this.emit('childAdded', child, this, index);
        child.emit('added', this);
    }

    removeChild<U extends C[]>(...children: U): U[0] {
        for (const child of children) {
            const index = this.children.indexOf(child);
            if (index === -1) continue;
            this.children.splice(index, 1);
            child.parent = null;
            this.emit('childRemoved', child, this, index);
            child.emit('removed', this);
        }
        return children[0]!;
    }

    removeChildAt<U extends C>(index: number): U {
        return this.removeChild(this.getChildAt(index)) as U;
    }

    removeChildren(beginIndex = 0, endIndex = this.children.length): C[] {
        const removed = this.children.slice(beginIndex, endIndex);
        this.removeChild(...removed);
        return removed;
    }

    removeFromParent(): void {
        this.parent?.removeChild(this);
    }

    getChildAt<U extends C>(index: number): U {
        const child = this.children[index];
        if (!child) throw new Error(`getChildAt: Index (${index}) does not exist.`);
        return child as U;
    }

    getChildIndex(child: C): number {
        const index = this.children.indexOf(child);
        if (index === -1) throw new Error('The supplied Container must be a child of the caller');
        return index;
    }

    setChildIndex(child: C, index: number): void {
        if (index < 0 || index >= this.children.length) {
            throw new Error(`The index ${index} supplied is out of bounds ${this.children.length}`);
        }
        this.getChildIndex(child);
        this.addChildAt(child, index);
    }

    swapChildren(a: C, b: C): void {
        const i = this.getChildIndex(a);
        const j = this.getChildIndex(b);
        this.children[i] = b;
        this.children[j] = a;
    }

    replaceChild(oldChild: C, newChild: C): void {
        const index = this.getChildIndex(oldChild);
        oldChild.updateLocalTransform();
        newChild.setFromMatrix(oldChild.localTransform);
        this.removeChild(oldChild);
        this.addChildAt(newChild, index);
    }

    /** Moves children here without moving them on the screen. */
    reparentChild<U extends C[]>(...children: U): U[0] {
        for (const child of children) this.reparentChildAt(child, this.children.length);
        return children[0]!;
    }

    reparentChildAt<U extends C>(child: U, index: number): U {
        const world = child.worldTransform.clone();
        this.addChildAt(child, Math.min(index, this.children.length - (child.parent === this ? 1 : 0)));
        child.setFromMatrix(world.prepend(this.worldTransform.clone().invert()));
        return child;
    }

    getChildByLabel(label: RegExp | string, deep = false): C | null {
        return this.getChildrenByLabel(label, deep)[0] ?? null;
    }

    getChildrenByLabel(label: RegExp | string, deep = false, out: C[] = []): C[] {
        for (const child of this.children) {
            if (typeof label === 'string' ? child.label === label : label.test(child.label ?? '')) out.push(child);
            if (deep) child.getChildrenByLabel(label, true, out as Container[]);
        }
        return out;
    }

    getChildByName(name: RegExp | string, deep?: boolean): C | null {
        return this.getChildByLabel(name, deep);
    }

    sortChildren(): void {
        if (!this.sortDirty) return;
        this.sortDirty = false;
        this.children.sort((a, b) => a.zIndex - b.zIndex);
    }

    // ── Transform ─────────────────────────────────────────────────────────

    get x(): number {
        return this._x;
    }
    set x(value: number) {
        if (this._x === value) return;
        this._x = value;
        if (this._position) this._position._x = value;
        this._localDirty = true;
    }

    get y(): number {
        return this._y;
    }
    set y(value: number) {
        if (this._y === value) return;
        this._y = value;
        if (this._position) this._position._y = value;
        this._localDirty = true;
    }

    get position(): ObservablePoint {
        // Most containers are moved by x and y alone and never need the object.
        this._position ??= new ObservablePoint(
            () => {
                this._x = this._position!._x;
                this._y = this._position!._y;
                this._localDirty = true;
            },
            this._x,
            this._y,
        );
        return this._position;
    }
    set position(value: PointData) {
        this.position.copyFrom(value);
    }

    get scale(): ObservablePoint {
        return this._scale;
    }
    set scale(value: PointData | number | string) {
        if (typeof value === 'object') this._scale.copyFrom(value);
        else this._scale.set(Number(value));
    }

    get pivot(): ObservablePoint {
        return this._pivot;
    }
    set pivot(value: PointData | number) {
        if (typeof value === 'number') this._pivot.set(value);
        else this._pivot.copyFrom(value);
    }

    /** Turns and grows around this point without moving the container, as a pivot would. */
    get origin(): ObservablePoint {
        return this._origin;
    }
    set origin(value: PointData | number) {
        if (typeof value === 'number') this._origin.set(value);
        else this._origin.copyFrom(value);
    }

    get skew(): ObservablePoint {
        return this._skew;
    }
    set skew(value: PointData) {
        this._skew.copyFrom(value);
    }

    get rotation(): number {
        return this._rotation;
    }
    set rotation(value: number) {
        if (this._rotation === value) return;
        this._rotation = value;
        this._localDirty = true;
    }

    /** `rotation`, in degrees. */
    get angle(): number {
        return (this._rotation * 180) / Math.PI;
    }
    set angle(value: number) {
        this.rotation = (value * Math.PI) / 180;
    }

    updateLocalTransform(): void {
        if (!this._localDirty) return;
        this._localDirty = false;
        const { _pivot: pivot, _origin: origin, _scale: scale, _skew: skew } = this;
        this._local.setTransform(
            this._x + origin._x,
            this._y + origin._y,
            pivot._x + origin._x,
            pivot._y + origin._y,
            scale._x,
            scale._y,
            this._rotation,
            skew._x,
            skew._y,
        );
    }

    get localTransform(): Matrix {
        this.updateLocalTransform();
        return this._local;
    }

    /** From this container to the stage, as it is now. */
    get worldTransform(): Matrix {
        this._world.copyFrom(this.localTransform);
        if (this.parent) this._world.prepend(this.parent.worldTransform);
        return this._world;
    }

    get groupTransform(): Matrix {
        return this.worldTransform;
    }

    setFromMatrix(matrix: Matrix): void {
        matrix.decompose(this);
    }

    updateTransform(options: {
        x?: number;
        y?: number;
        scaleX?: number;
        scaleY?: number;
        rotation?: number;
        skewX?: number;
        skewY?: number;
        pivotX?: number;
        pivotY?: number;
        originX?: number;
        originY?: number;
    }): this {
        this.position.set(options.x ?? this.x, options.y ?? this.y);
        this.scale.set(options.scaleX ?? this._scale.x, options.scaleY ?? this._scale.y);
        this.rotation = options.rotation ?? this.rotation;
        this.skew.set(options.skewX ?? this._skew.x, options.skewY ?? this._skew.y);
        this.pivot.set(options.pivotX ?? this._pivot.x, options.pivotY ?? this._pivot.y);
        this.origin.set(options.originX ?? this._origin.x, options.originY ?? this._origin.y);
        return this;
    }

    toGlobal<P extends PointData = Point>(position: PointData, point?: P, _skipUpdate?: boolean): P {
        return this.worldTransform.apply(position, point);
    }

    toLocal<P extends PointData = Point>(position: PointData, from?: Container, point?: P, _skipUpdate?: boolean): P {
        const global = from ? from.toGlobal(position) : position;
        return this.worldTransform.applyInverse(global, point);
    }

    getGlobalPosition(point: Point = new Point(), _skipUpdate?: boolean): Point {
        if (this.parent) return this.parent.toGlobal({ x: this._x, y: this._y }, point);
        return point.set(this._x, this._y);
    }

    // ── Size ──────────────────────────────────────────────────────────────

    get width(): number {
        return Math.abs(this._scale.x * this.getLocalBounds().width);
    }
    set width(value: number) {
        this.resizeTo(value, undefined);
    }

    get height(): number {
        return Math.abs(this._scale.y * this.getLocalBounds().height);
    }
    set height(value: number) {
        this.resizeTo(undefined, value);
    }

    private resizeTo(width: number | undefined, height: number | undefined): void {
        const bounds = this.getLocalBounds();
        if (width !== undefined) {
            this._scale.x = bounds.width ? (width / bounds.width) * (Math.sign(this._scale.x) || 1) : 1;
        }
        if (height !== undefined) {
            this._scale.y = bounds.height ? (height / bounds.height) * (Math.sign(this._scale.y) || 1) : 1;
        }
    }

    getSize(out: { width: number; height: number } = { width: 0, height: 0 }): { width: number; height: number } {
        const bounds = this.getLocalBounds();
        out.width = Math.abs(this._scale.x * bounds.width);
        out.height = Math.abs(this._scale.y * bounds.height);
        return out;
    }

    setSize(value: number | { width: number; height?: number }, height?: number): void {
        if (typeof value === 'object') this.resizeTo(value.width, value.height ?? value.width);
        else this.resizeTo(value, height ?? value);
    }

    /** What this container itself draws, without its children. Nothing for a plain one. */
    protected addOwnBounds(_bounds: Bounds, _matrix: Matrix | null): void {}

    /** Adds what can be seen of this branch; `matrix` leads from here to the caller. */
    _addBounds(out: Bounds, matrix: Matrix | null): void {
        if (this.boundsArea) {
            out.addRect(this.boundsArea, matrix);
            return;
        }
        const target = this._mask ? new Bounds() : out;
        this.addOwnBounds(target, matrix);
        for (const child of this.children) {
            if (!child._visible || child._maskUses > 0) continue;
            const childMatrix = child.localTransform.clone();
            if (matrix) childMatrix.prepend(matrix);
            child._addBounds(target, childMatrix);
        }
        if (!this._mask) return;
        if (!this._maskInverse) {
            const toHere = this._mask.worldTransform.clone().prepend(this.worldTransform.clone().invert());
            const mask = new Bounds();
            this._mask._addBounds(mask, matrix ? toHere.prepend(matrix) : toHere);
            target.addBoundsMask(mask);
        }
        if (target.isPositive) out.addBounds(target, null);
    }

    getLocalBounds(out: Bounds = new Bounds()): Bounds {
        out.clear();
        this._addBounds(out, null);
        if (!out.isValid) out.set(0, 0, 0, 0);
        return out;
    }

    /** The box around this container on the stage. */
    getBounds(_skipUpdate?: boolean, out: Bounds = new Bounds()): Bounds {
        out.clear();
        this._addBounds(out, this.worldTransform.clone());
        if (!out.isValid) out.set(0, 0, 0, 0);
        return out;
    }

    // ── Looks ─────────────────────────────────────────────────────────────

    get alpha(): number {
        return this._alpha;
    }
    set alpha(value: number) {
        this._alpha = value;
    }

    get tint(): number {
        return this._tint;
    }
    set tint(value: ColorSource) {
        this._tint = typeof value === 'number' ? value : Color.shared.setValue(value ?? 0xffffff).toNumber();
    }

    get visible(): boolean {
        return this._visible;
    }
    set visible(value: boolean) {
        if (this._visible === value) return;
        this._visible = value;
        this.emit('visibleChanged', value);
    }

    get worldVisible(): boolean {
        return this._visible && (this.parent?.worldVisible ?? true);
    }

    getGlobalAlpha(_skipUpdate?: boolean): number {
        return this._alpha * (this.parent?.getGlobalAlpha() ?? 1);
    }

    getGlobalTint(_skipUpdate?: boolean): number {
        return multiplyColors(this._tint, this.parent?.getGlobalTint() ?? 0xffffff);
    }

    get zIndex(): number {
        return this._zIndex;
    }
    set zIndex(value: number) {
        if (this._zIndex === value) return;
        this._zIndex = value;
        if (!this.parent) return;
        this.parent.sortableChildren = true;
        this.parent.sortDirty = true;
    }

    get mask(): Mask {
        return this._mask;
    }
    set mask(value: Mask | number) {
        this.setMask({ mask: typeof value === 'number' ? null : value });
    }

    setMask({ mask, inverse = false, channel = 'red' }: MaskOptions): void {
        if (this._mask) this._mask._maskUses--;
        this._mask = mask;
        this._maskInverse = inverse;
        this._maskChannel = channel;
        if (mask) mask._maskUses++;
    }

    get _inverseMask(): boolean {
        return this._maskInverse;
    }

    get filters(): readonly Filter[] {
        return this._filters;
    }
    set filters(value: Filter | readonly Filter[] | null | undefined) {
        this._filters = value ? ([value].flat() as Filter[]) : [];
    }

    // The engine draws the whole tree in a few calls already, so grouping a part of
    // it changes nothing; these exist so that code which asks for it keeps working.
    isRenderGroup = false;
    enableRenderGroup(): void {
        this.isRenderGroup = true;
    }
    disableRenderGroup(): void {
        this.isRenderGroup = false;
    }

    /**
     * Draws this branch once and then its picture, with its filters and mask, until
     * `updateCacheTexture()`. For what takes long to draw and hardly changes.
     */
    cacheAsTexture(value: boolean | CacheAsTextureOptions): void {
        this._cache?.picture?.destroy(true);
        this._cache = value ? { options: value === true ? {} : value, picture: null, bounds: new Bounds() } : null;
    }
    get isCachedAsTexture(): boolean {
        return this._cache !== null;
    }
    updateCacheTexture(): void {
        if (this._cache) this.cacheAsTexture(this._cache.options);
    }

    // ── Events ────────────────────────────────────────────────────────────

    get interactive(): boolean {
        return this.eventMode === 'static' || this.eventMode === 'dynamic';
    }
    set interactive(value: boolean) {
        this.eventMode = value ? 'static' : 'passive';
    }

    isInteractive(): boolean {
        return this.interactive;
    }

    /** Whether a point in this container's own space is on what it draws itself. */
    containsPoint(_point: PointData): boolean {
        return false;
    }

    addEventListener(
        type: string,
        listener: ((event: any) => void) | { handleEvent(event: any): void },
        options?: boolean | { capture?: boolean; once?: boolean },
    ): void {
        const capture = typeof options === 'object' ? options.capture : options;
        const once = typeof options === 'object' && options.once;
        const handler = typeof listener === 'function' ? listener : listener.handleEvent;
        const context = typeof listener === 'function' ? undefined : listener;
        this[once ? 'once' : 'on'](capture ? `${type}capture` : type, handler, context);
    }

    removeEventListener(
        type: string,
        listener: ((event: any) => void) | { handleEvent(event: any): void },
        options?: boolean | { capture?: boolean },
    ): void {
        const capture = typeof options === 'object' ? options.capture : options;
        const handler = typeof listener === 'function' ? listener : listener.handleEvent;
        const context = typeof listener === 'function' ? undefined : listener;
        this.off(capture ? `${type}capture` : type, handler, context);
    }

    // ── Drawing ───────────────────────────────────────────────────────────

    /** Writes this branch into the frame, back to front. `local` stands in for where this container is. */
    _render(
        list: DisplayList,
        parent: Matrix,
        parentTint: number,
        parentAlpha: number,
        parentBlend: BlendMode,
        local = this.localTransform,
    ): void {
        if (!this._visible || !this.renderable || this._maskUses > 0) return;
        this.onRender?.(list.renderer);
        const alpha = parentAlpha * this._alpha;
        if (alpha <= 0) return;

        const world = this._frame.appendFrom(local, parent);
        const tint = multiplyColors(this._tint, parentTint);
        const blend = this.blendMode === 'inherit' ? parentBlend : this.blendMode;

        if (this._cache) this.drawCached(list, world, tint, alpha, blend);
        else this.drawWithEffects(list, world, tint, alpha, blend);
    }

    private drawBranch(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        if (isShaderBlendMode(blend)) {
            const own = new Bounds();
            this.addOwnBounds(own, world);
            list.renderer.filter._blend(list, blend, own, () => this.drawSelf(list, world, tint, alpha, 'normal'));
        } else {
            this.drawSelf(list, world, tint, alpha, blend);
        }
        if (!this.children.length) return;
        if (this.sortableChildren) this.sortChildren();
        for (const child of this.children) child._render(list, world, tint, alpha, blend);
    }

    /** The filters run first, and the mask cuts what they made. */
    private drawWithEffects(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const mask = this._mask;
        if (!mask && !this._filters.length) {
            this.drawBranch(list, world, tint, alpha, blend);
            return;
        }
        // Squashed flat, there is nothing to see, and no way back to the mask's place.
        if (world.a * world.d === world.b * world.c) return;
        const effects = list.renderer.filter;
        let isPicture = false;
        if (mask) {
            const maskWorld = world.clone().append(this.worldTransform.clone().invert()).append(mask.worldTransform);
            isPicture = mask._isPictureMask;
            if (isPicture) {
                this._maskFilter ??= new MaskFilter({ sprite: mask as unknown as Sprite });
                const filter = Object.assign(this._maskFilter, {
                    sprite: mask,
                    inverse: this._maskInverse,
                    channel: this._maskChannel,
                });
                const area = new Bounds();
                mask._addBounds(area, maskWorld);
                if (!effects._push(list, this, world, [filter], this._maskInverse ? null : area)) return;
            } else {
                list.pushMask(mask, maskWorld, this._maskInverse);
            }
        }
        if (this._filters.length > 0 && effects._push(list, this, world, this._filters)) {
            this.drawBranch(list, world, tint, alpha, blend);
            effects._pop();
        } else if (list.masks && State._usesDepth && meetsInDepth(this)) {
            // Under a mask each shader is drawn apart, and these have to meet: take them all there.
            list.wholeApart('normal', () => this.drawBranch(list, world, tint, alpha, blend));
        } else {
            this.drawBranch(list, world, tint, alpha, blend);
        }
        if (isPicture) effects._pop();
        else if (mask) list.popMask();
    }

    private drawCached(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const cache = this._cache!;
        const { bounds } = cache;
        if (!cache.picture) {
            const { resolution = list.target.root.scale, scaleMode, antialias = list.renderer.antialias } = cache.options;
            this.getLocalBounds(bounds);
            bounds.set(Math.floor(bounds.minX), Math.floor(bounds.minY), Math.ceil(bounds.maxX), Math.ceil(bounds.maxY));
            if (!bounds.isPositive) return;
            const { width, height } = bounds;
            cache.picture = RenderTexture.create({ width, height, resolution, scaleMode, antialias });
            list.drawInto(cache.picture, bounds.minX, bounds.minY, [0, 0, 0, 0], (own) =>
                this.drawWithEffects(list, own, 0xffffff, 1, 'normal'),
            );
        }
        const { source, uvs } = cache.picture;
        const { minX, minY, maxX, maxY } = bounds;
        const draw = (mode: BlendMode): void => list.quad(source, world, minX, minY, maxX, maxY, uvs, tint, alpha, mode);
        if (!isShaderBlendMode(blend)) {
            draw(blend);
            return;
        }
        const area = new Bounds();
        area.addBounds(bounds, world);
        list.renderer.filter._blend(list, blend, area, () => draw('normal'));
    }

    /** As a mask, this shows as much as its picture is bright, and not just where it is. */
    get _isPictureMask(): boolean {
        return false;
    }

    /** What this kind of container draws before its children. */
    protected drawSelf(_list: DisplayList, _world: Matrix, _tint: number, _alpha: number, _blend: BlendMode): void {}

    destroy(options: DestroyOptions = false): void {
        if (this.destroyed) return;
        this.destroyed = true;
        const children = this.removeChildren();
        this.removeFromParent();
        this.setMask({ mask: null });
        this.cacheAsTexture(false);
        this.emit('destroyed', this);
        this.removeAllListeners();
        this.onRender = null;
        const all = typeof options === 'boolean' ? options : options?.children;
        if (all) for (const child of children) child.destroy(options);
    }
}

/** Whether anything in the branch is tested for depth. */
function meetsInDepth(container: Container): boolean {
    if ((container as { state?: unknown }).state instanceof State) {
        if ((container as unknown as { state: State }).state.depthTest) return true;
    }
    return container.children.some((child) => child.visible && meetsInDepth(child));
}

/** Assigns what was given, in an order where sizes come after what they depend on. */
export function applyOptions(target: Container, options: ContainerOptions): void {
    const { children, parent, width, height, ...rest } = options;
    for (const [key, value] of Object.entries(rest)) {
        if (value !== undefined) (target as unknown as Record<string, unknown>)[key] = value;
    }
    if (children) target.addChild(...children);
    parent?.addChild(target);
    if (width !== undefined) target.width = width;
    if (height !== undefined) target.height = height;
}
