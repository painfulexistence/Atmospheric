import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource } from '../Color.js';
import { Point, type PointData } from '../maths/Point.js';
import type { Renderer } from '../renderer/Renderer.js';
import type { Texture } from '../textures/Texture.js';
import { writeGLTF } from './files.js';
import type { EngineCamera, EngineLight, EngineModule, EngineObject, EngineRigidbody, Vec3 } from './module.js';

/** A 3D shape the engine holds. Share one between as many entities as you like. */
export class Mesh3D {
    constructor(readonly id: number) {}
}
/** How the surface of a mesh looks. */
export class Material {
    constructor(readonly id: number) {}
}

export interface MaterialOptions {
    color?: ColorSource;
    /** 0 a mirror, 1 chalk. */
    roughness?: number;
    metallic?: number;
    doubleSided?: boolean;
    map?: Texture;
    normalMap?: Texture;
}

export interface LightOptions {
    type?: 'point' | 'directional';
    color?: ColorSource;
    ambient?: ColorSource;
    intensity?: number;
    direction?: Vec3;
    castShadow?: boolean;
    /** Directional lights: how far around its position there are shadows; the smaller, the sharper. */
    shadowDistance?: number;
    attenuation?: Vec3;
}

export interface CameraOptions {
    /** In degrees, from top to bottom. */
    fov?: number;
    near?: number;
    far?: number;
    /** Which way it looks; away from the viewer, along -z, when left out. */
    direction?: Vec3;
    /** A point to look at, in place of `direction`. */
    lookAt?: Vec3;
}

export interface RigidbodyOptions {
    shape?: 'box' | 'sphere' | 'capsule';
    /** Of a box. */
    size?: Vec3;
    /** Of a sphere or a capsule. */
    radius?: number;
    /** Of a capsule, without its round ends. */
    height?: number;
    /** 0 stands still and holds everything up. */
    mass?: number;
    friction?: number;
    restitution?: number;
    linearDamping?: number;
    angularDamping?: number;
    /** 0 on an axis stops all movement along it. */
    linearFactor?: Vec3;
    angularFactor?: Vec3;
    gravity?: boolean;
    kinematic?: boolean;
}

export interface EntityOptions {
    name?: string;
    position?: Vec3;
    /** Around x, y and z, in radians. */
    rotation?: Vec3;
    scale?: Vec3 | number;
    parent?: Entity;
}

export interface SkyOptions {
    top?: ColorSource;
    horizon?: ColorSource;
}

export interface PostProcessOptions {
    tonemap?: boolean;
    exposure?: number;
    bloom?: boolean;
    bloomThreshold?: number;
    bloomStrength?: number;
    chromaticAberration?: boolean;
    vignette?: boolean;
    crt?: boolean;
    vhs?: boolean;
}

export interface RaycastHit {
    entity: Entity | null;
    point: Vec3;
    normal: Vec3;
    distance: number;
}

const rgb = (color: ColorSource): Vec3 => new Color(color).toRgbArray() as Vec3;

// The numbers of a place, and what to note when they are written to: transforms.hpp.
const POSITION = 0;
const ROTATION = 3;
const SCALE = 6;
const MOVED = 1;
const TURNED = 2;
const UNREAD = 4;

/** Something in the 3D world: a place, and whatever is put there. */
export class Entity extends EventEmitter<{ collide: [other: Entity]; destroyed: [entity: Entity] }> {
    name: string;
    destroyed = false;
    light: EngineLight | null = null;
    camera: EngineCamera | null = null;
    rigidbody: EngineRigidbody | null = null;
    readonly children: Entity[] = [];
    private _parent: Entity | null = null;
    private readonly handle: EngineObject;
    private reports = false;
    /** Where the engine has its place, in floats, and what it notes changes in. */
    private readonly place: number;
    private readonly state: number;

    /** @internal Entities come from `world.spawn()`. */
    constructor(
        private readonly world: World,
        private readonly engine: EngineModule,
        handle: EngineObject,
        name: string,
    ) {
        super();
        this.handle = handle;
        this.name = name;
        this.place = handle.getPlace() >>> 2;
        this.state = handle.getTransformState();
    }

    private get object(): EngineObject {
        if (this.destroyed) throw new Error(`The entity ${this.name || '(no name)'} has been destroyed`);
        return this.handle;
    }

    /** Three numbers of its place, as they are in the engine's memory. */
    private read(first: number): Vec3 {
        const { HEAPF32: floats } = this.engine;
        const at = this.place + first;
        return [floats[at]!, floats[at + 1]!, floats[at + 2]!];
    }

    private write(first: number, [x, y, z]: Vec3, change: number): void {
        const { HEAPF32: floats } = this.engine;
        const at = this.place + first;
        floats[at] = x;
        floats[at + 1] = y;
        floats[at + 2] = z;
        this.note(change);
    }

    private note(change: number): void {
        const { HEAPU8: bytes } = this.engine;
        bytes[this.state]! |= change;
        bytes[this.world._changedFlag] = 1;
    }

    /** The position is the engine's to set where a rigidbody has to go along. */
    private get isHeld(): boolean {
        return this.destroyed || this.rigidbody !== null;
    }

    // Arrays are copies: assign a new one, or change one axis with x, y and z.
    get position(): Vec3 {
        return this.destroyed ? this.object.position : this.read(POSITION);
    }
    set position(value: Vec3) {
        if (this.isHeld) this.object.position = value;
        else this.write(POSITION, value, MOVED);
    }
    get rotation(): Vec3 {
        // After a rigidbody has turned it, the engine has yet to work the angles out.
        return this.destroyed || this.isUnread ? this.object.rotation : this.read(ROTATION);
    }
    set rotation(value: Vec3) {
        if (this.isHeld || this.isUnread) this.object.rotation = value;
        else this.write(ROTATION, value, TURNED);
    }
    get scale(): Vec3 {
        return this.destroyed ? this.object.scale : this.read(SCALE);
    }
    set scale(value: Vec3 | number) {
        const size: Vec3 = typeof value === 'number' ? [value, value, value] : value;
        if (this.isHeld || this.isUnread) this.object.scale = size;
        else this.write(SCALE, size, TURNED);
    }
    private get isUnread(): boolean {
        return (this.engine.HEAPU8[this.state]! & UNREAD) !== 0;
    }
    get velocity(): Vec3 {
        return this.object.velocity;
    }
    set velocity(value: Vec3) {
        this.object.velocity = value;
    }
    /** Where it is in the world, its parents' places included. */
    get worldPosition(): Vec3 {
        return this.object.getWorldPosition();
    }

    get x(): number {
        return this.axis(0);
    }
    set x(value: number) {
        this.setAxis(0, value);
    }
    get y(): number {
        return this.axis(1);
    }
    set y(value: number) {
        this.setAxis(1, value);
    }
    get z(): number {
        return this.axis(2);
    }
    set z(value: number) {
        this.setAxis(2, value);
    }
    private axis(axis: number): number {
        return this.destroyed ? this.position[axis]! : this.engine.HEAPF32[this.place + axis]!;
    }
    private setAxis(axis: number, value: number): void {
        if (this.isHeld) {
            const position = this.position;
            position[axis] = value;
            this.position = position;
        } else {
            this.engine.HEAPF32[this.place + axis] = value;
            this.note(MOVED);
        }
    }

    get visible(): boolean {
        return this.object.isActive;
    }
    set visible(value: boolean) {
        this.object.isActive = value;
    }

    get parent(): Entity | null {
        return this._parent;
    }
    set parent(value: Entity | null) {
        for (let at = value; at; at = at._parent) if (at === this) throw new Error('An entity cannot hold itself');
        if (this._parent) this._parent.children.splice(this._parent.children.indexOf(this), 1);
        this._parent = value;
        value?.children.push(this);
        this.object.setParent(value?.object ?? null);
    }

    /** What it looks like. It has one mesh: another one takes its place. */
    addMesh(mesh: Mesh3D, material?: Material): this {
        this.object.addMesh(mesh.id, material?.id ?? 0);
        return this;
    }

    addLight({ color = 0xffffff, ambient = 0x000000, ...options }: LightOptions = {}): this {
        this.light = this.object.addLight({ ...options, color: rgb(color), ambient: rgb(ambient) });
        return this;
    }

    /** The world is seen from here. */
    addCamera({ direction = [0, 0, -1], lookAt, ...options }: CameraOptions = {}): this {
        this.camera = this.object.addCamera(options);
        if (lookAt) this.lookAt(lookAt);
        else this.camera.setEyeDirection(direction);
        return this;
    }

    /** Turns its camera towards a point of the world. */
    lookAt(point: Vec3): this {
        if (!this.camera) throw new Error('Only an entity with a camera can look at something');
        const [x, y, z] = this.worldPosition;
        this.camera.setEyeDirection([point[0] - x, point[1] - y, point[2] - z]);
        return this;
    }

    addRigidbody(options: RigidbodyOptions = {}): this {
        this.rigidbody = this.object.addRigidbody(options);
        if (this.reports) this.object.reportCollisions();
        return this;
    }

    /** Calls back whenever something else starts to touch this; it needs a rigidbody. */
    onCollide(listener: (other: Entity) => void): this {
        if (!this.reports) this.object.reportCollisions();
        this.reports = true;
        return this.on('collide', listener);
    }

    destroy(): void {
        if (this.destroyed) return;
        for (const child of this.children.slice()) child.destroy();
        if (this._parent) this.parent = null;
        this.world._forget(this, this.handle);
        this.destroyed = true;
        this.emit('destroyed', this);
        this.removeAllListeners();
    }
}

/** The 3D world behind the stage. Nothing of it is drawn until it is first used. */
export class World {
    private readonly entities = new Map<number, Entity>();
    private enabled = false;
    /** @internal Where the engine is told that any entity has changed. */
    readonly _changedFlag: number;

    constructor(
        private readonly engine: EngineModule,
        private readonly renderer: Renderer,
    ) {
        engine.setSceneEnabled(false);
        this._changedFlag = engine.getTransformsChangedFlag();
    }

    /** Whether the world is drawn. Turns on by itself with the first entity. */
    get visible(): boolean {
        return this.enabled;
    }
    set visible(value: boolean) {
        this.enabled = value;
        this.engine.setSceneEnabled(value);
    }

    spawn(options: EntityOptions = {}): Entity {
        if (!this.enabled && !this.entities.size) this.visible = true;
        const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, name = '' } = options;
        const size: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale;
        const handle = this.engine.spawn(position, rotation, size);
        if (name) handle.setName(name);
        const entity = new Entity(this, this.engine, handle, name);
        this.entities.set(handle.getAddress(), entity);
        if (options.parent) entity.parent = options.parent;
        return entity;
    }

    /** @internal */
    _forget(_entity: Entity, handle: EngineObject): void {
        this.entities.delete(handle.getAddress());
        this.engine.destroy(handle);
    }

    createBox(size = 1): Mesh3D {
        return new Mesh3D(this.engine.createCubeMesh(size));
    }
    createSphere(radius = 0.5, segments = 24): Mesh3D {
        return new Mesh3D(this.engine.createSphereMesh(radius, segments));
    }
    createPlane(width = 1, depth = width): Mesh3D {
        return new Mesh3D(this.engine.createPlaneMesh(width, depth));
    }
    createCapsule(radius = 0.5, height = 1): Mesh3D {
        return new Mesh3D(this.engine.createCapsuleMesh(radius, height));
    }

    /** A .glb, or a .gltf with the files it names. */
    async loadGLTF(url: string): Promise<Mesh3D> {
        const id = this.engine.loadGLTF(await writeGLTF(this.engine, url));
        if (!id) throw new Error(`${url} could not be read as a glTF`);
        return new Mesh3D(id);
    }

    createMaterial({ color = 0xffffff, map, normalMap, ...options }: MaterialOptions = {}): Material {
        const upload = (texture?: Texture): number => (texture ? (this.renderer._textureId(texture.source) ?? 0) : 0);
        return new Material(
            this.engine.createMaterial({
                ...options,
                color: rgb(color),
                map: upload(map),
                normalMap: upload(normalMap),
            }),
        );
    }

    setSky({ top, horizon }: SkyOptions): void {
        this.engine.setSky({ ...(top !== undefined && { top: rgb(top) }), ...(horizon !== undefined && { horizon: rgb(horizon) }) });
    }

    /** Effects over the world; the stage is drawn after them and stays as it is. */
    setPostProcess(options: PostProcessOptions): void {
        this.engine.setPostProcess(options);
    }

    setGravity(acceleration: Vec3): void {
        this.engine.setGravity(acceleration);
    }

    /** The nearest rigidbody on the way from one point to another. */
    raycast(from: Vec3, to: Vec3): RaycastHit | null {
        const hit = this.engine.raycast(from, to);
        if (!hit) return null;
        const { point, normal, distance, address } = hit;
        return { entity: this.entities.get(address) ?? null, point, normal, distance };
    }

    /** The line of sight under a point of the stage, from the near to the far end. */
    private sight({ x, y }: PointData): [Vec3, Vec3] {
        const { resolution } = this.renderer;
        const at = (depth: number): Vec3 => this.engine.screenToWorld([x * resolution, y * resolution, depth]);
        return [at(-1), at(1)];
    }

    /** What is under a point of the stage, such as `event.global`. */
    pick(point: PointData): RaycastHit | null {
        return this.raycast(...this.sight(point));
    }

    /** The point of the world that lies under one of the stage, this far from the camera. */
    pointAt(point: PointData, distance: number): Vec3 {
        const [near, far] = this.sight(point);
        const way = far.map((value, axis) => value - near[axis]!);
        const scale = distance / Math.hypot(...way);
        return near.map((value, axis) => value + way[axis]! * scale) as Vec3;
    }

    /** Where a point of the world is on the stage, or null when it is behind the camera. */
    toStage(position: Vec3): Point | null {
        const [x, y, depth] = this.engine.worldToScreen(position);
        const { resolution } = this.renderer;
        return depth > 1 ? null : new Point(x / resolution, y / resolution);
    }

    /** @internal */
    _dispatchCollisions(): void {
        const pairs: [Entity, Entity][] = [];
        this.engine.takeCollisions((object, other) => {
            const a = this.entities.get(object);
            const b = this.entities.get(other);
            if (a && b) pairs.push([a, b]);
        });
        for (const [a, b] of pairs) if (!a.destroyed && !b.destroyed) a.emit('collide', b);
    }

    /** @internal */
    _destroy(): void {
        this.entities.clear();
    }
}
