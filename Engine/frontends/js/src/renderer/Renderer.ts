import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource } from '../Color.js';
import type { EngineModule } from '../engine/module.js';
import { withBytes } from '../engine/module.js';
import { EventSystem } from '../events/EventSystem.js';
import { Matrix } from '../maths/Matrix.js';
import { Rectangle } from '../maths/shapes.js';
import type { Container } from '../scene/Container.js';
import { type TextureSource, VideoSource } from '../textures/TextureSource.js';
import { uid } from '../utils.js';
import { DisplayList } from './DisplayList.js';
import type { Geometry } from './Geometry.js';

export enum RendererType {
    WEBGL = 1,
    WEBGPU = 2,
    BOTH = 3,
}

interface UploadedTexture {
    id: number;
    version: number;
    width: number;
    height: number;
    nearest: boolean;
}

class BackgroundSystem {
    private readonly _color: Color;
    private _alpha: number;

    constructor(
        color: ColorSource,
        alpha: number,
        private readonly apply: (color: Color, alpha: number) => void,
    ) {
        this._color = new Color(color);
        this._alpha = alpha;
        this.apply(this._color, alpha);
    }

    get color(): Color {
        return this._color;
    }
    set color(value: ColorSource) {
        this._color.setValue(value);
        this.apply(this._color, this._alpha);
    }
    get alpha(): number {
        return this._alpha;
    }
    set alpha(value: number) {
        this._alpha = value;
        this.apply(this._color, value);
    }
}

export interface RendererEvents {
    resize: [width: number, height: number, resolution: number];
    prerender: [];
    postrender: [];
}

/** Hands the scene to the engine, and everything the scene is drawn with. */
export class Renderer extends EventEmitter<RendererEvents> {
    readonly uid = uid();
    readonly type: RendererType;
    readonly name: 'webgl' | 'webgpu';
    readonly screen = new Rectangle();
    readonly background: BackgroundSystem;
    readonly events: EventSystem;
    /** Seconds the engine moves on with the next frame: physics, animation, particles. */
    _pendingTime = 0;
    /** Called once the engine has moved on. */
    _afterStep: () => void = () => {};

    private _resolution: number;
    private readonly root = new Matrix();
    private readonly list: DisplayList;
    private readonly textures = new Map<number, UploadedTexture>();
    private readonly geometries = new Map<number, { id: number; version: number; geometry: Geometry }>();

    constructor(
        readonly engine: EngineModule,
        readonly canvas: HTMLCanvasElement,
        options: {
            width: number;
            height: number;
            resolution: number;
            autoDensity: boolean;
            background: ColorSource;
            backgroundAlpha: number;
        },
    ) {
        super();
        this.name = engine.isWebGPU() ? 'webgpu' : 'webgl';
        this.type = engine.isWebGPU() ? RendererType.WEBGPU : RendererType.WEBGL;
        this._resolution = options.resolution;
        this.autoDensity = options.autoDensity;
        this.list = new DisplayList(this, this.root);
        this.background = new BackgroundSystem(options.background, options.backgroundAlpha, (color, alpha) =>
            engine.setClearColor(color.red * alpha, color.green * alpha, color.blue * alpha, alpha),
        );
        this.events = new EventSystem(canvas, (client, out) => {
            const box = canvas.getBoundingClientRect();
            out.set(
                ((client.x - box.left) * this.screen.width) / (box.width || 1),
                ((client.y - box.top) * this.screen.height) / (box.height || 1),
            );
        });
        this.resize(options.width, options.height);
    }

    readonly autoDensity: boolean;

    get resolution(): number {
        return this._resolution;
    }
    set resolution(value: number) {
        this.resize(this.screen.width, this.screen.height, value);
    }

    /** In pixels of the canvas. */
    get width(): number {
        return this.canvas.width;
    }
    get height(): number {
        return this.canvas.height;
    }

    resize(width: number, height: number, resolution = this._resolution): void {
        this._resolution = resolution;
        const pixelWidth = Math.max(1, Math.round(width * resolution));
        const pixelHeight = Math.max(1, Math.round(height * resolution));
        const { style } = this.canvas;
        const shown = { width: style.width, height: style.height };
        this.engine.resize(pixelWidth, pixelHeight);
        this.screen.set(0, 0, pixelWidth / resolution, pixelHeight / resolution);
        this.root.set(resolution, 0, 0, resolution, 0, 0);
        // GLFW clears the size the page gave the canvas.
        style.width = this.autoDensity ? `${this.screen.width}px` : shown.width;
        style.height = this.autoDensity ? `${this.screen.height}px` : shown.height;
        this.emit('resize', this.screen.width, this.screen.height, resolution);
    }

    /** Draws `container` over the 3D world and moves the engine on by one frame. */
    render(target: Container | { container: Container }): void {
        const container = 'container' in target ? target.container : target;
        this.events.setRoot(container);
        this.emit('prerender');
        this.collect();
        this.list.clear();
        container._render(this.list, this.root, 0xffffff, 1, 'normal');

        const { data } = this.list;
        // Look the memory up after reserving: that may have moved it.
        const pointer = this.engine.reserveDisplayList(data.length);
        this.engine.HEAPU32.set(data, pointer >>> 2);
        this.engine.commitDisplayList(data.length);

        const seconds = this._pendingTime;
        this._pendingTime = 0;
        this.engine.step(seconds);
        this._afterStep();
        this.emit('postrender');
    }

    /** The engine's texture for a source, uploaded when it is new or has changed. */
    _textureId(source: TextureSource): number | undefined {
        if (source.destroyed || !source.isReady) return undefined;
        if (source instanceof VideoSource && source.isPlaying) source.version++;
        const known = this.textures.get(source.uid);
        if (known && known.version === source.version) return known.id;

        const { pixelWidth: width, pixelHeight: height } = source;
        const nearest = source.scaleMode === 'nearest';
        const sameShape = known && known.width === width && known.height === height && known.nearest === nearest;
        const id = withBytes(this.engine, source.getPixels(), (pixels) => {
            if (sameShape) {
                this.engine.updateTexture(known.id, pixels, width, height);
                return known.id;
            }
            if (known) this.engine.destroyTexture(known.id);
            return this.engine.createTexture(pixels, width, height, nearest);
        });
        if (!known) source.once('unload', () => this.dropTexture(source.uid));
        this.textures.set(source.uid, { id, version: source.version, width, height, nearest });
        return id;
    }

    private dropTexture(sourceUid: number): void {
        const texture = this.textures.get(sourceUid);
        if (!texture) return;
        this.textures.delete(sourceUid);
        this.engine.destroyTexture(texture.id);
    }

    _geometryId(geometry: Geometry): number {
        let entry = this.geometries.get(geometry.uid);
        if (!entry) {
            entry = { id: this.engine.createGeometry(), version: -1, geometry };
            this.geometries.set(geometry.uid, entry);
        }
        if (entry.version !== geometry.version) {
            entry.version = geometry.version;
            const { id } = entry;
            const { positions, uvs, indices } = geometry;
            withBytes(this.engine, positions, (p) =>
                withBytes(this.engine, uvs, (u) =>
                    withBytes(this.engine, indices, (i) =>
                        this.engine.setGeometry(id, p, u, positions.length / 2, i, indices.length),
                    ),
                ),
            );
        }
        return entry.id;
    }

    /** Lets go of the triangles of drawings that are gone. */
    private collect(): void {
        for (const [key, { id, geometry }] of this.geometries) {
            if (!geometry.destroyed) continue;
            this.engine.destroyGeometry(id);
            this.geometries.delete(key);
        }
    }

    generateTexture(): never {
        throw new Error('Drawing into a texture is not supported. Draw on a canvas and use Texture.from(canvas).');
    }

    destroy(): void {
        this.events.destroy();
        for (const uid of [...this.textures.keys()]) this.dropTexture(uid);
        this.geometries.clear();
        this.removeAllListeners();
    }
}
