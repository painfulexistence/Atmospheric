import { NO_SLOT } from '../scene/nodes.js';
import { EventEmitter } from 'eventemitter3';
import { uid, warnOnce } from '../utils.js';
import { type ScaleMode, TextureStyle, type TextureStyleOptions, type WrapMode } from './TextureStyle.js';

export type AlphaMode = 'no-premultiply-alpha' | 'premultiply-alpha-on-upload' | 'premultiplied-alpha';

export type TextureResource =
    | ImageBitmap
    | HTMLImageElement
    | HTMLCanvasElement
    | HTMLVideoElement
    | OffscreenCanvas
    | VideoFrame
    | Uint8Array
    | Uint8ClampedArray
    | Float32Array
    | null;

export interface TextureSourceOptions<T = TextureResource> extends TextureStyleOptions {
    resource?: T;
    /** In points: pixels divided by `resolution`. Taken from the resource when left out. */
    width?: number;
    height?: number;
    resolution?: number;
    style?: TextureStyle | TextureStyleOptions;
    alphaMode?: AlphaMode;
    format?: string;
    label?: string;
    antialias?: boolean;
    autoGenerateMipmaps?: boolean;
    autoGarbageCollect?: boolean;
}

type Drawable = Exclude<TextureResource, Uint8Array | Uint8ClampedArray | Float32Array | null>;

let scratch: OffscreenCanvas | null = null;

/** The pixels of an image or a canvas: RGBA, colours not multiplied by alpha. */
function readPixels(resource: Drawable, width: number, height: number): Uint8ClampedArray {
    if (resource instanceof OffscreenCanvas || resource instanceof HTMLCanvasElement) {
        const own = resource.getContext('2d') as CanvasRenderingContext2D | null;
        if (own) return own.getImageData(0, 0, width, height).data;
    }
    scratch ??= new OffscreenCanvas(1, 1);
    if (scratch.width < width) scratch.width = width;
    if (scratch.height < height) scratch.height = height;
    const context = scratch.getContext('2d', { willReadFrequently: true })!;
    context.clearRect(0, 0, width, height);
    context.drawImage(resource, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
}

/** Pixels on their way to the GPU, shared by every Texture cut from them. */
export class TextureSource<T = TextureResource> extends EventEmitter {
    static defaultOptions: { scaleMode?: ScaleMode; resolution: number } = { resolution: 1 };

    readonly uid = uid();
    label: string;
    uploadMethodId = 'unknown';
    destroyed = false;
    /** Where the engine looks for its texture (scene/nodes.ts). */
    _slot = NO_SLOT;
    alphaMode: AlphaMode;
    format: string;
    /** Goes up with every change, so a renderer knows when to upload again. */
    version = 0;
    /** Drawn into: whether edges are smooth. */
    readonly antialias: boolean;

    private _resource: T;
    private _width = 1;
    private _height = 1;
    private _resolution: number;
    private _style!: TextureStyle;

    constructor(public readonly options: TextureSourceOptions<T> = {}) {
        super();
        this.label = options.label ?? '';
        this.antialias = options.antialias ?? false;
        this._resource = (options.resource ?? null) as T;
        this._resolution = options.resolution ?? TextureSource.defaultOptions.resolution;
        const { style, scaleMode = TextureSource.defaultOptions.scaleMode } = options;
        this.style = style instanceof TextureStyle ? style : new TextureStyle({ ...options, scaleMode, ...style });
        this.alphaMode = options.alphaMode ?? 'premultiply-alpha-on-upload';
        this.format = options.format ?? 'rgba8unorm';
        if (options.width) this._width = options.width * this._resolution;
        else this._width = this.resourceWidth || 1;
        if (options.height) this._height = options.height * this._resolution;
        else this._height = this.resourceHeight || 1;
    }

    /** True once there is something to show. */
    get isReady(): boolean {
        return this._resource !== null;
    }

    get resource(): T {
        return this._resource;
    }
    set resource(value: T) {
        if (value === this._resource) return;
        this._resource = value;
        this.resize(this.resourceWidth / this._resolution, this.resourceHeight / this._resolution);
        this.update();
    }

    /** So that a source can stand where a texture is asked for. */
    get source(): this {
        return this;
    }

    get style(): TextureStyle {
        return this._style;
    }
    set style(value: TextureStyle) {
        if (value === this._style) return;
        this._style?.off('change', this.onStyleChange, this);
        this._style = value;
        value.on('change', this.onStyleChange, this);
        this.onStyleChange();
    }

    private onStyleChange(): void {
        this.version++;
        this.emit('styleChange', this);
    }

    get scaleMode(): ScaleMode {
        return this._style.scaleMode;
    }
    set scaleMode(value: ScaleMode) {
        this._style.scaleMode = value;
    }
    get addressMode(): WrapMode {
        return this._style.addressMode;
    }
    set addressMode(value: WrapMode) {
        this._style.addressMode = value;
    }

    get width(): number {
        return this._width / this._resolution;
    }
    get height(): number {
        return this._height / this._resolution;
    }
    get pixelWidth(): number {
        return this._width;
    }
    get pixelHeight(): number {
        return this._height;
    }
    get resolution(): number {
        return this._resolution;
    }
    set resolution(value: number) {
        this._resolution = value;
        this.emit('resize', this);
    }

    get resourceWidth(): number {
        const r = this._resource as { videoWidth?: number; naturalWidth?: number; displayWidth?: number; width?: number };
        return r?.videoWidth ?? r?.naturalWidth ?? r?.displayWidth ?? r?.width ?? 0;
    }
    get resourceHeight(): number {
        const r = this._resource as {
            videoHeight?: number;
            naturalHeight?: number;
            displayHeight?: number;
            height?: number;
        };
        return r?.videoHeight ?? r?.naturalHeight ?? r?.displayHeight ?? r?.height ?? 0;
    }

    resize(width = this.width, height = this.height, resolution = this._resolution): boolean {
        const pixelWidth = Math.round(width * resolution);
        const pixelHeight = Math.round(height * resolution);
        this._resolution = resolution;
        if (pixelWidth === this._width && pixelHeight === this._height) return false;
        this._width = pixelWidth;
        this._height = pixelHeight;
        this.version++;
        this.emit('resize', this);
        return true;
    }

    /** Call after changing the resource's pixels. */
    update(): void {
        const width = this.resourceWidth;
        const height = this.resourceHeight;
        if (width && height) this.resize(width / this._resolution, height / this._resolution);
        this.version++;
        this.emit('update', this);
    }

    unload(): void {
        this.emit('unload', this);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.emit('unload', this);
        this.emit('destroy', this);
        this._resource = null as T;
        this.removeAllListeners();
    }

    /** Whether this holds 32-bit floats, as data for shaders. */
    get isFloat(): boolean {
        return this._resource instanceof Float32Array;
    }

    /** RGBA, colours multiplied by alpha: what the engine's blend modes expect. */
    getPixels(): Uint8Array | Float32Array {
        const count = this._width * this._height * 4;
        const resource = this._resource as TextureResource;
        if (!resource) return new Uint8Array(count);
        if (resource instanceof Float32Array) {
            if (resource.length < count) throw new Error('Float textures need four numbers for every pixel (rgba32float)');
            return resource.subarray(0, count);
        }

        if (resource instanceof Uint8Array || resource instanceof Uint8ClampedArray) {
            const pixels = new Uint8Array(count);
            pixels.set(resource.subarray(0, count));
            if (this.format.startsWith('bgra8')) {
                for (let i = 0; i < count; i += 4) {
                    const blue = pixels[i]!;
                    pixels[i] = pixels[i + 2]!;
                    pixels[i + 2] = blue;
                }
            } else if (!this.format.startsWith('rgba8')) {
                warnOnce(`Texture format ${this.format} is read as rgba8unorm.`);
            }
            if (this.alphaMode === 'premultiply-alpha-on-upload') premultiply(pixels);
            return pixels;
        }
        if (ArrayBuffer.isView(resource)) throw new Error('Textures are made from 8-bit data or from 32-bit floats');

        const data = readPixels(resource, this._width, this._height);
        const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        premultiply(pixels);
        return pixels;
    }

    static test(_resource: unknown): boolean {
        return false;
    }

    static from(options: TextureSourceOptions | TextureResource): TextureSource {
        return sourceFrom(options);
    }
}

function premultiply(pixels: Uint8Array): void {
    for (let i = 3; i < pixels.length; i += 4) {
        const alpha = pixels[i]!;
        if (alpha === 255) continue;
        pixels[i - 3] = Math.round((pixels[i - 3]! * alpha) / 255);
        pixels[i - 2] = Math.round((pixels[i - 2]! * alpha) / 255);
        pixels[i - 1] = Math.round((pixels[i - 1]! * alpha) / 255);
    }
}

export class ImageSource extends TextureSource<Drawable> {
    override uploadMethodId = 'image';
}

type PixelData = Uint8Array | Uint8ClampedArray | Float32Array;

export class BufferImageSource extends TextureSource<PixelData> {
    override uploadMethodId = 'buffer';

    constructor(options: TextureSourceOptions<PixelData | ArrayBuffer>) {
        const data = options.resource;
        super({
            ...options,
            resource: data instanceof ArrayBuffer ? new Uint8Array(data) : data,
            format: options.format ?? (data instanceof Float32Array ? 'rgba32float' : 'rgba8unorm'),
        } as TextureSourceOptions<PixelData>);
    }
}

/** A canvas this source owns or was given; call update() after drawing on it. */
export class CanvasSource extends TextureSource<HTMLCanvasElement | OffscreenCanvas> {
    override uploadMethodId = 'image';

    constructor(options: TextureSourceOptions<HTMLCanvasElement | OffscreenCanvas>) {
        const resource = options.resource ?? document.createElement('canvas');
        if (!options.resource) {
            resource.width = Math.round((options.width ?? 1) * (options.resolution ?? 1));
            resource.height = Math.round((options.height ?? 1) * (options.resolution ?? 1));
        }
        super({ ...options, resource });
    }

    get context2D(): CanvasRenderingContext2D {
        return this.resource.getContext('2d') as CanvasRenderingContext2D;
    }

    override resize(width = this.width, height = this.height, resolution = this.resolution): boolean {
        const changed = super.resize(width, height, resolution);
        if (changed && this.resource) {
            this.resource.width = this.pixelWidth;
            this.resource.height = this.pixelHeight;
        }
        return changed;
    }
}

/** Shows the frame the video is on; the renderer reads it again every frame it plays. */
export class VideoSource extends TextureSource<HTMLVideoElement> {
    override uploadMethodId = 'video';

    get isPlaying(): boolean {
        const video = this.resource;
        return !!video && !video.paused && !video.ended && video.readyState >= 2;
    }

    override get isReady(): boolean {
        return !!this.resource && this.resource.readyState >= 2;
    }
}

function sourceFrom(input: TextureSourceOptions | TextureResource): TextureSource {
    const isOptions = !!input && typeof input === 'object' && 'resource' in input;
    const options = (isOptions ? input : { resource: input }) as TextureSourceOptions;
    const resource = options.resource;
    if (ArrayBuffer.isView(resource)) {
        return new BufferImageSource(options as TextureSourceOptions<Uint8Array>) as unknown as TextureSource;
    }
    if (typeof HTMLVideoElement !== 'undefined' && resource instanceof HTMLVideoElement) {
        return new VideoSource(options as TextureSourceOptions<HTMLVideoElement>) as unknown as TextureSource;
    }
    if (
        (typeof HTMLCanvasElement !== 'undefined' && resource instanceof HTMLCanvasElement) ||
        (typeof OffscreenCanvas !== 'undefined' && resource instanceof OffscreenCanvas)
    ) {
        return new CanvasSource(options as TextureSourceOptions<HTMLCanvasElement>) as unknown as TextureSource;
    }
    return new ImageSource(options as TextureSourceOptions<HTMLImageElement>) as unknown as TextureSource;
}
