import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource } from '../Color.js';
import type { EngineModule } from '../engine/module.js';
import { withBytes } from '../engine/module.js';
import { EventSystem } from '../events/EventSystem.js';
import { FilterSystem } from '../filters/FilterSystem.js';
import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import { Rectangle } from '../maths/shapes.js';
import type { Container } from '../scene/Container.js';
import { RenderTexture } from '../textures/RenderTexture.js';
import { Texture } from '../textures/Texture.js';
import { type TextureSource, VideoSource } from '../textures/TextureSource.js';
import { uid, warnOnce } from '../utils.js';
import type { Buffer } from './Buffer.js';
import { DisplayList } from './DisplayList.js';
import { ExtractSystem, type GenerateTextureOptions } from './Extract.js';
import type { Shader } from './Shader.js';
import type { StageGeometry } from './StageGeometry.js';
import { type CompiledShader, compileShader } from './encodeShader.js';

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
    /** Made to be drawn into, and not from a picture. */
    isTarget: boolean;
}

export interface RenderOptions {
    container: Container;
    /** What to draw on; the canvas when left out. */
    target?: Texture | TextureSource | null;
    /** Whether to start from an empty target, which is the default. */
    clear?: boolean;
    /** What an empty target is filled with: transparent when left out. */
    clearColor?: ColorSource;
    /** Stands in for the container's own position, scale and rotation. */
    transform?: Matrix;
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
    readonly filter = new FilterSystem(this);
    readonly extract = new ExtractSystem(this);
    /** Seconds the engine moves on with the next frame: physics, animation, particles. */
    _pendingTime = 0;
    /** Called once the engine has moved on. */
    _afterStep: () => void = () => {};

    private _resolution: number;
    private readonly root = new Matrix();
    private readonly list = new DisplayList(this);
    private readonly textures = new Map<number, UploadedTexture>();
    private readonly geometries = new Map<number, { id: number; version: number; geometry: StageGeometry }>();
    private readonly buffers = new Map<number, { id: number; version: number }>();
    private readonly shaders = new Map<number, CompiledShader | null>();
    /** Lists being put together. Until they are drawn, nothing they name may go. */
    private lists = 0;
    private readonly trash: (() => void)[] = [];

    constructor(
        readonly engine: EngineModule,
        readonly canvas: HTMLCanvasElement,
        options: {
            width: number;
            height: number;
            resolution: number;
            autoDensity: boolean;
            antialias: boolean;
            background: ColorSource;
            backgroundAlpha: number;
        },
    ) {
        super();
        this.name = engine.isWebGPU() ? 'webgpu' : 'webgl';
        this.type = engine.isWebGPU() ? RendererType.WEBGPU : RendererType.WEBGL;
        this._resolution = options.resolution;
        this.autoDensity = options.autoDensity;
        this.antialias = options.antialias;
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
    /** Whether edges on the canvas are smooth. */
    readonly antialias: boolean;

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

    /**
     * Draws `container` over the 3D world and moves the engine on by one frame. With
     * a `target` it only draws, and right away.
     */
    render(input: Container | RenderOptions): void {
        const options = 'container' in input ? (input as RenderOptions) : { container: input as Container };
        const { container, target, transform } = options;
        if (target) {
            this.renderInto(options, target);
            return;
        }
        if (options.clearColor !== undefined || options.clear === false) {
            warnOnce('The canvas is always cleared, with renderer.background.');
        }
        this.events.setRoot(container);
        this.emit('prerender');
        this.collect();
        this.write(this.list, () => {
            this.list.begin(this.width, this.height, this._resolution);
            container._render(this.list, this.root, 0xffffff, 1, 'normal', transform);
        });
        this.engine.commitDisplayList(this.list.length);

        const seconds = this._pendingTime;
        this._pendingTime = 0;
        this.engine.step(seconds);
        this.emptyTrash();
        this._afterStep();
        this.emit('postrender');
    }

    private renderInto({ container, clear = true, clearColor, transform }: RenderOptions, target: Texture | TextureSource): void {
        const texture = target instanceof Texture ? target : new Texture({ source: target });
        // As given: a colour that is not opaque is not multiplied by its alpha, as in PixiJS.
        const { red, green, blue, alpha } = new Color(clearColor ?? [0, 0, 0, 0]);
        this._drawNow((list) => {
            // The frame of a texture shows the scene, wherever in its source that is.
            const { x, y } = texture.frame;
            const color = clear ? [red, green, blue, alpha] : null;
            list.drawInto(texture, -x, -y, color, (world) =>
                container._render(list, world, 0xffffff, 1, 'normal', transform),
            );
        });
    }

    /** Draws into textures without waiting for the next frame. */
    _drawNow(draw: (list: DisplayList) => void): void {
        // Not the list of the frame: this may be called while that is being put together.
        const list = new DisplayList(this);
        this.write(list, () => draw(list));
        this.engine.drawDisplayListNow(list.length);
        this.emptyTrash();
    }

    /** Puts a list together and into the engine's memory. */
    private write(list: DisplayList, draw: () => void): void {
        this.lists++;
        try {
            draw();
        } finally {
            this.lists--;
        }
        const { data } = list;
        // Look the memory up after reserving: that may have moved it.
        const pointer = this.engine.reserveDisplayList(data.length);
        this.engine.HEAPU32.set(data, pointer >>> 2);
    }

    /** Destroys something once no list that may name it is waiting to be drawn. */
    private discard(destroy: () => void): void {
        this.trash.push(destroy);
    }
    private emptyTrash(): void {
        if (this.lists > 0) return;
        for (const destroy of this.trash.splice(0)) destroy();
    }

    /** The engine's texture for a source, uploaded when it is new or has changed. */
    _textureId(source: TextureSource): number | undefined {
        const known = this.textures.get(source.uid);
        if (known?.isTarget) return this._targetId(source);
        if (source.destroyed || !source.isReady) return undefined;
        if (source instanceof VideoSource && source.isPlaying) source.version++;
        if (known && known.version === source.version) return known.id;

        const { pixelWidth: width, pixelHeight: height } = source;
        const nearest = source.scaleMode === 'nearest';
        const sameShape = known && known.width === width && known.height === height && known.nearest === nearest;
        const id = withBytes(this.engine, source.getPixels(), (pixels) => {
            if (source.isFloat) return this.engine.createFloatTexture(pixels, width, height);
            if (sameShape) {
                this.engine.updateTexture(known.id, pixels, width, height);
                return known.id;
            }
            return this.engine.createTexture(pixels, width, height, nearest);
        });
        this.keepTexture(source, { id, version: source.version, width, height, nearest, isTarget: false });
        return id;
    }

    /** The engine's texture for a source that is drawn into. */
    _targetId(source: TextureSource): number {
        const known = this.textures.get(source.uid);
        const width = Math.max(1, Math.round(source.pixelWidth));
        const height = Math.max(1, Math.round(source.pixelHeight));
        const nearest = source.scaleMode === 'nearest';
        if (known?.isTarget && known.width === width && known.height === height && known.nearest === nearest) {
            return known.id;
        }
        const id = this.engine.createCanvasTexture(width, height, nearest, source.antialias);
        this.keepTexture(source, { id, version: source.version, width, height, nearest, isTarget: true });
        return id;
    }

    private keepTexture(source: TextureSource, texture: UploadedTexture): void {
        const known = this.textures.get(source.uid);
        if (!known) source.once('unload', () => this.dropTexture(source.uid));
        else if (known.id !== texture.id) this.discard(() => this.engine.destroyTexture(known.id));
        this.textures.set(source.uid, texture);
    }

    private dropTexture(sourceUid: number): void {
        const texture = this.textures.get(sourceUid);
        if (!texture) return;
        this.textures.delete(sourceUid);
        this.discard(() => this.engine.destroyTexture(texture.id));
    }

    /** The engine's buffer, with what the JavaScript one holds now. */
    _bufferId(buffer: Buffer, forIndices: boolean): number {
        let entry = this.buffers.get(buffer.uid);
        if (!entry) {
            entry = { id: this.engine.createBuffer(forIndices), version: -1 };
            this.buffers.set(buffer.uid, entry);
            const { id } = entry;
            buffer.once('destroy', () => {
                this.buffers.delete(buffer.uid);
                this.discard(() => this.engine.destroyBuffer(id));
            });
        }
        if (entry.version !== buffer.version) {
            entry.version = buffer.version;
            const { id } = entry;
            withBytes(this.engine, buffer.data, (data) => this.engine.updateBuffer(id, data, buffer.data.byteLength));
        }
        return entry.id;
    }

    /** What the engine made of a shader's program, or null when it cannot be used. */
    _compiled(shader: Shader): CompiledShader | null {
        const isWebGPU = this.name === 'webgpu';
        const program = isWebGPU ? shader.gpuProgram : shader.glProgram;
        if (!program) {
            warnOnce(`A shader without a ${isWebGPU ? 'gpuProgram (WGSL)' : 'glProgram (GLSL)'} is not drawn here.`);
            return null;
        }
        let compiled = this.shaders.get(program.uid);
        if (compiled === undefined) {
            compiled = compileShader(this, shader);
            this.shaders.set(program.uid, compiled);
        }
        return compiled;
    }

    _geometryId(geometry: StageGeometry): number {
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

    /** A new texture with a picture of a container. Destroy it, with its source, when done. */
    generateTexture(input: Container | GenerateTextureOptions): RenderTexture {
        const options = 'target' in input ? (input as GenerateTextureOptions) : { target: input as Container };
        const { target: container, defaultAnchor, clearColor } = options;
        const resolution = options.resolution || this._resolution;
        const { x, y, width, height } = options.frame ?? container.getLocalBounds(new Bounds());
        const target = RenderTexture.create({
            ...options.textureSourceOptions,
            // Whole points, as in PixiJS.
            width: Math.trunc(Math.max(width, 1 / resolution)) || 1,
            height: Math.trunc(Math.max(height, 1 / resolution)) || 1,
            resolution,
            antialias: options.antialias || this.antialias,
            textureOptions: { defaultAnchor },
        });
        this.render({ container, target, clearColor, transform: new Matrix().translate(-x, -y) });
        return target;
    }

    destroy(): void {
        this.events.destroy();
        for (const uid of [...this.textures.keys()]) this.dropTexture(uid);
        this.trash.length = 0; // the engine goes as a whole
        this.geometries.clear();
        this.buffers.clear();
        this.shaders.clear();
        this.removeAllListeners();
    }
}
