import { Texture } from '../textures/Texture.js';
import { ImageSource, type TextureSource, type TextureSourceOptions, VideoSource } from '../textures/TextureSource.js';
import { CanvasTextMetrics } from '../text/CanvasTextMetrics.js';
import { Cache } from './Cache.js';
import { Spritesheet, type SpritesheetData } from './Spritesheet.js';

// biome-ignore lint/suspicious/noExplicitAny: what is loaded depends on the file.
type Any = any;

export interface UnresolvedAsset {
    alias?: string | string[];
    src?: string | string[] | { src: string; format?: string }[];
    data?: Any;
    format?: string;
    parser?: string;
    loadParser?: string;
}
export interface AssetsBundle {
    name: string;
    assets: UnresolvedAsset[] | Record<string, string | string[] | UnresolvedAsset>;
}
export interface AssetsManifest {
    bundles: AssetsBundle[];
}
export interface AssetInitOptions {
    basePath?: string;
    defaultSearchParams?: string | Record<string, string>;
    manifest?: string | AssetsManifest;
    [key: string]: unknown;
}
export type ProgressCallback = (progress: number) => void;

interface Resolved {
    url: string;
    names: string[];
    data: Any;
    format: string;
}

const IMAGES = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp']);
const FONTS = new Set(['woff2', 'woff', 'ttf', 'otf']);
const VIDEOS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov']);

/** The kind of file a parser named in PixiJS reads. */
const PARSER_FORMATS: Record<string, string> = {
    texture: 'png',
    loadTextures: 'png',
    svg: 'svg',
    loadSVG: 'svg',
    json: 'json',
    loadJson: 'json',
    text: 'txt',
    loadTxt: 'txt',
    'web-font': 'woff2',
    loadWebFont: 'woff2',
    video: 'mp4',
    loadVideo: 'mp4',
};

function formatOf(url: string): string {
    const mime = /^data:(?:image|font|video|application|text)\/(?:x-)?([\w-]+)/i.exec(url)?.[1];
    if (mime) return mime === 'plain' ? 'txt' : mime.toLowerCase();
    return (
        url
            .split(/[?#]/)[0]!
            .split('.')
            .pop()
            ?.toLowerCase() ?? ''
    );
}

async function fetchOk(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
    return response;
}

async function loadImage(url: string, format: string): Promise<ImageBitmap | HTMLImageElement> {
    if (format !== 'svg' && !format.startsWith('svg+')) {
        const blob = await (await fetchOk(url)).blob();
        return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = url;
    await image.decode();
    return image;
}

export class AssetsClass {
    readonly cache = Cache;
    private basePath = '';
    private searchParams = '';
    private readonly entries = new Map<string, UnresolvedAsset>();
    private readonly bundles = new Map<string, string[]>();
    private readonly loading = new Map<string, Promise<Any>>();

    async init(options: AssetInitOptions = {}): Promise<void> {
        this.basePath = options.basePath ?? '';
        const params = options.defaultSearchParams;
        this.searchParams = params ? new URLSearchParams(params).toString() : '';
        if (!options.manifest) return;
        const manifest =
            typeof options.manifest === 'string' ? await this.load<AssetsManifest>(options.manifest) : options.manifest;
        for (const bundle of manifest.bundles) this.addBundle(bundle.name, bundle.assets);
    }

    /** Names for files, to load them by. */
    add(assets: UnresolvedAsset | UnresolvedAsset[]): void {
        for (const asset of [assets].flat()) {
            for (const name of [asset.alias ?? []].flat()) this.entries.set(name, asset);
        }
    }

    addBundle(name: string, assets: AssetsBundle['assets']): void {
        const list = Array.isArray(assets)
            ? assets
            : Object.entries(assets).map(([alias, value]) =>
                  typeof value === 'object' && !Array.isArray(value) ? { alias, ...value } : { alias, src: value },
              );
        this.add(list);
        this.bundles.set(
            name,
            list.map((asset) => [asset.alias ?? []].flat()[0] ?? this.resolve(asset).url),
        );
    }

    /** What to load for a name, an address or a description. */
    private resolve(asset: string | UnresolvedAsset): Resolved {
        const known = typeof asset === 'string' ? this.entries.get(asset) : undefined;
        const entry = known ?? (typeof asset === 'string' ? { src: asset } : asset);
        const aliases = [entry.alias ?? []].flat();
        const first = [entry.src ?? aliases].flat()[0];
        // A description with no address of its own: one that was added under that name.
        if (!entry.src && aliases[0] && this.entries.get(aliases[0])?.src) return this.resolve(aliases[0]);
        const src = typeof first === 'object' ? first.src : first;
        if (!src) throw new Error(`[Assets] Nothing to load for ${JSON.stringify(asset)}`);

        let url = src;
        if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(src)) url = new URL(this.basePath + slash(this.basePath) + src, base()).href;
        else url = new URL(src, base()).href;
        if (this.searchParams && !url.startsWith('data:')) url += (url.includes('?') ? '&' : '?') + this.searchParams;
        const parser = entry.parser ?? entry.loadParser;
        const format = (parser && PARSER_FORMATS[parser]) ?? entry.format ?? formatOf(url);
        const names = [...new Set([...aliases, src, url, ...(typeof asset === 'string' ? [asset] : [])])];
        return { url, names, data: entry.data, format };
    }

    async load<T = Any>(asset: string | UnresolvedAsset, onProgress?: ProgressCallback): Promise<T>;
    async load<T = Any>(
        assets: (string | UnresolvedAsset)[],
        onProgress?: ProgressCallback,
    ): Promise<Record<string, T>>;
    async load(assets: Any, onProgress?: ProgressCallback): Promise<Any> {
        const list: (string | UnresolvedAsset)[] = Array.isArray(assets) ? assets : [assets];
        let done = 0;
        const results = await Promise.all(
            list.map(async (asset) => {
                const result = await this.loadOne(this.resolve(asset));
                onProgress?.(++done / list.length);
                return result;
            }),
        );
        if (!Array.isArray(assets)) return results[0];
        const out: Record<string, Any> = {};
        list.forEach((asset, i) => {
            const name = typeof asset === 'string' ? asset : ([asset.alias ?? []].flat()[0] ?? [asset.src].flat()[0]);
            out[String(name)] = results[i];
        });
        return out;
    }

    async loadBundle(names: string | string[], onProgress?: ProgressCallback): Promise<Any> {
        const list = [names].flat();
        const assets = list.map((name) => {
            const bundle = this.bundles.get(name);
            if (!bundle) throw new Error(`[Assets] There is no bundle called ${name}`);
            return bundle;
        });
        const total = assets.flat().length;
        let done = 0;
        const loaded = await Promise.all(
            assets.map(async (bundle) => {
                const entries = bundle.map(async (name) => {
                    const value = await this.load(name);
                    onProgress?.(++done / total);
                    return [name, value] as const;
                });
                return Object.fromEntries(await Promise.all(entries));
            }),
        );
        return typeof names === 'string' ? loaded[0] : Object.fromEntries(list.map((name, i) => [name, loaded[i]]));
    }

    /** Loads without waiting, so that a later load has less to do. */
    async backgroundLoad(assets: string | string[]): Promise<void> {
        for (const asset of [assets].flat()) this.load(asset).catch(() => {});
    }

    async backgroundLoadBundle(names: string | string[]): Promise<void> {
        this.loadBundle(names).catch(() => {});
    }

    private loadOne(asset: Resolved): Promise<Any> {
        let promise = this.loading.get(asset.url);
        if (!promise) {
            promise = this.read(asset);
            this.loading.set(asset.url, promise);
            // A failed file may be asked for again.
            promise.catch(() => this.loading.delete(asset.url));
        }
        return promise.then((value) => {
            for (const name of asset.names) if (value !== undefined && !Cache.has(name)) Cache.set(name, value);
            return value;
        });
    }

    private async read({ url, data, format }: Resolved): Promise<Any> {
        if (IMAGES.has(format) || format === 'svg' || format.startsWith('svg+')) {
            const resource = await loadImage(url, format);
            const { resolution: own, ...options } = (data ?? {}) as TextureSourceOptions;
            const resolution = own ?? Number(/@([\d.]+)x/.exec(url)?.[1] ?? 1);
            const source = new ImageSource({ ...options, resource, resolution, label: url });
            return new Texture({ source: source as unknown as TextureSource, label: url });
        }
        if (FONTS.has(format)) return this.loadFont(url, data);
        if (VIDEOS.has(format)) return loadVideo(url, data);
        if (format === 'json') {
            const json = await (await fetchOk(url)).json();
            return json?.frames && json?.meta?.image !== undefined ? this.loadSheet(url, json, data) : json;
        }
        if (['txt', 'text', 'xml', 'fnt', 'csv', 'md', 'glsl', 'wgsl', 'vert', 'frag'].includes(format)) {
            return (await fetchOk(url)).text();
        }
        if (['glb', 'bin', 'wasm', 'hdr'].includes(format)) return (await fetchOk(url)).arrayBuffer();
        throw new Error(`[Assets] No parser for ${url}; say which one with { src, parser }`);
    }

    private async loadFont(url: string, data: Any): Promise<FontFace | FontFace[]> {
        const file = decodeURIComponent(url.split(/[?#]/)[0]!.split('/').pop()!.replace(/\.\w+$/, ''));
        const family =
            data?.family ??
            file
                .replace(/[-_]+/g, ' ')
                .replace(/\b\w/g, (letter) => letter.toUpperCase())
                .trim();
        const { weights = ['normal'], family: _family, ...descriptors } = data ?? {};
        const faces = await Promise.all(
            weights.map(async (weight: string) => {
                const face = await new FontFace(family, `url('${url}')`, { ...descriptors, weight }).load();
                document.fonts.add(face);
                return face;
            }),
        );
        CanvasTextMetrics.clearMetrics();
        return faces.length === 1 ? faces[0] : faces;
    }

    private async loadSheet(url: string, json: SpritesheetData, data: Any): Promise<Spritesheet> {
        const image = data?.imageFilename ?? json.meta.image!;
        const folder = url.slice(0, url.lastIndexOf('/') + 1);
        const texture = data?.texture ?? (await this.load<Texture>({ src: folder + image, data: data?.textureOptions }));
        const sheet = new Spritesheet(texture, json, { cachePrefix: data?.cachePrefix });
        await sheet.parse();
        for (const [name, frame] of sheet.cacheKeys) if (!Cache.has(name)) Cache.set(name, frame);
        const others = data?.ignoreMultiPack ? [] : (json.meta.related_multi_packs ?? []);
        sheet.linkedSheets = await Promise.all(
            others.map((name) => this.load<Spritesheet>({ src: folder + name, data: { ...data, ignoreMultiPack: true } })),
        );
        return sheet;
    }

    get<T = Any>(key: string): T;
    get<T = Any>(keys: string[]): Record<string, T>;
    get(keys: string | string[]): Any {
        if (typeof keys === 'string') return Cache.get(keys);
        return Object.fromEntries(keys.map((key) => [key, Cache.get(key)]));
    }

    async unload(assets: string | UnresolvedAsset | (string | UnresolvedAsset)[]): Promise<void> {
        for (const asset of [assets].flat()) {
            const { url, names } = this.resolve(asset);
            const value = await this.loading.get(url)?.catch(() => undefined);
            this.loading.delete(url);
            for (const name of names) Cache.remove(name);
            if (value instanceof Texture) {
                value.destroy(true);
            } else if (value instanceof Spritesheet) {
                for (const [name] of value.cacheKeys) Cache.remove(name);
                value.destroy(true);
            } else if (typeof FontFace !== 'undefined' && value instanceof FontFace) {
                document.fonts.delete(value);
            }
        }
    }

    async unloadBundle(names: string | string[]): Promise<void> {
        for (const name of [names].flat()) await this.unload(this.bundles.get(name) ?? []);
    }

    /** Which formats to prefer: here the first address given is the one that is loaded. */
    setPreferences(_preferences: unknown): void {}

    reset(): void {
        this.entries.clear();
        this.bundles.clear();
        this.loading.clear();
        Cache.reset();
    }
}

async function loadVideo(url: string, data: Any): Promise<Texture> {
    const video = document.createElement('video');
    const { autoPlay = true, loop = false, muted = true, playsinline = true, ...options } = data ?? {};
    Object.assign(video, { crossOrigin: 'anonymous', loop, muted, playsInline: playsinline, preload: 'auto', src: url });
    await new Promise<void>((resolve, reject) => {
        video.addEventListener('canplay', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error(`${url}: the video cannot be played`)), { once: true });
        video.load();
    });
    if (autoPlay) video.play().catch(() => {});
    const source = new VideoSource({ ...options, resource: video, label: url });
    return new Texture({ source: source as unknown as TextureSource, label: url });
}

const base = (): string => (typeof document === 'undefined' ? location.href : document.baseURI);
const slash = (path: string): string => (path && !path.endsWith('/') ? '/' : '');

export const Assets = new AssetsClass();
