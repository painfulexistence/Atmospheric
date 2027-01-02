import type { ColorSource } from './Color.js';
import { UPDATE_PRIORITY, Ticker } from './Ticker.js';
import { Audio } from './engine/Audio.js';
import { Input } from './engine/Input.js';
import { World } from './engine/World.js';
import { type EngineOptions, loadEngine } from './engine/load.js';
import type { EngineModule } from './engine/module.js';
import type { Rectangle } from './maths/shapes.js';
import { Renderer } from './renderer/Renderer.js';
import { Container, type DestroyOptions, type EventMode } from './scene/Container.js';

export interface ApplicationOptions extends EngineOptions {
    width?: number;
    height?: number;
    /** Pixels of the canvas per point of the stage. */
    resolution?: number;
    /** Sets the canvas's size on the page, so that a higher resolution is sharper and not larger. */
    autoDensity?: boolean;
    antialias?: boolean;
    background?: ColorSource;
    backgroundColor?: ColorSource;
    backgroundAlpha?: number;
    canvas?: HTMLCanvasElement;
    /** @deprecated use `canvas` */
    view?: HTMLCanvasElement;
    resizeTo?: Window | HTMLElement;
    autoStart?: boolean;
    sharedTicker?: boolean;
    hello?: boolean;
    eventMode?: EventMode;
    eventFeatures?: Partial<EventSystemFeatures>;
    roundPixels?: boolean;
    [key: string]: unknown;
}
interface EventSystemFeatures {
    move: boolean;
    globalMove: boolean;
    click: boolean;
    wheel: boolean;
}

/**
 * A canvas, the stage drawn on it and the ticker that redraws it, as in PixiJS.
 * Behind the stage there is a 3D world, and beside it physics, sound and input.
 */
export class Application {
    stage: Container = new Container();
    renderer!: Renderer;
    ticker!: Ticker;
    audio!: Audio;
    input!: Input;
    resizeTo: Window | HTMLElement | null = null;

    private engine!: EngineModule;
    private _world!: World;
    private resizeFrame: number | null = null;

    async init(options: ApplicationOptions = {}): Promise<void> {
        const canvas = options.canvas ?? options.view ?? document.createElement('canvas');
        const resolution = options.resolution ?? 1;
        const width = options.width ?? 800;
        const height = options.height ?? 600;
        const engine = await loadEngine(canvas, options);
        await engine.createApplication({
            width: Math.round(width * resolution),
            height: Math.round(height * resolution),
            antialias: options.antialias ?? false,
        });
        this.engine = engine;
        this.renderer = new Renderer(engine, canvas, {
            width,
            height,
            resolution,
            autoDensity: options.autoDensity ?? false,
            antialias: options.antialias ?? false,
            background: options.background ?? options.backgroundColor ?? 0x000000,
            backgroundAlpha: options.backgroundAlpha ?? 1,
        });
        if (options.eventMode) this.stage.eventMode = options.eventMode;
        Object.assign(this.renderer.events.features, options.eventFeatures);

        this._world = new World(engine, this.renderer);
        this.audio = new Audio(engine);
        this.input = new Input(engine);
        this.renderer._afterStep = () => this._world._dispatchCollisions();

        if (options.resizeTo) {
            this.resizeTo = options.resizeTo;
            globalThis.addEventListener('resize', this.queueResize);
            this.resize();
        }
        this.ticker = options.sharedTicker ? Ticker.shared : new Ticker();
        this.ticker.add(this.advance, this, UPDATE_PRIORITY.INTERACTION);
        this.ticker.add(this.render, this, UPDATE_PRIORITY.LOW);
        if (options.autoStart ?? true) this.ticker.start();
    }

    get canvas(): HTMLCanvasElement {
        return this.renderer.canvas;
    }
    /** @deprecated use `canvas` */
    get view(): HTMLCanvasElement {
        return this.renderer.canvas;
    }
    /** The 3D world behind the stage. */
    get world(): World {
        this.renderer._hasWorld = true;
        return this._world;
    }
    get screen(): Rectangle {
        return this.renderer.screen;
    }
    get domContainerRoot(): HTMLElement | null {
        return this.canvas.parentElement;
    }

    private advance(ticker: Ticker): void {
        this.renderer._pendingTime = ticker.deltaMS / 1000;
        this.renderer.events.update(ticker.deltaMS);
    }

    /** Draws the stage. The ticker, which passes itself along, need not when nothing has changed. */
    render(ticker?: unknown): void {
        this.renderer._mayStay = ticker instanceof Ticker;
        this.renderer.render(this.stage);
        this.renderer._mayStay = false;
    }

    start(): void {
        this.ticker.start();
    }

    stop(): void {
        this.ticker.stop();
    }

    readonly queueResize = (): void => {
        this.cancelResize();
        this.resizeFrame = requestAnimationFrame(() => this.resize());
    };

    cancelResize(): void {
        if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
        this.resizeFrame = null;
    }

    /** Fits the canvas into `resizeTo`. */
    resize(): void {
        if (!this.resizeTo) return;
        this.cancelResize();
        const isWindow = this.resizeTo === globalThis.window;
        const width = isWindow ? window.innerWidth : (this.resizeTo as HTMLElement).clientWidth;
        const height = isWindow ? window.innerHeight : (this.resizeTo as HTMLElement).clientHeight;
        this.renderer.resize(width, height);
        this.render();
    }

    destroy(
        rendererOptions: boolean | { removeView?: boolean; releaseGlobalResources?: boolean } = false,
        options: DestroyOptions = false,
    ): void {
        this.cancelResize();
        globalThis.removeEventListener('resize', this.queueResize);
        this.ticker.remove(this.advance, this);
        this.ticker.remove(this.render, this);
        this.ticker.destroy();
        const { canvas } = this;
        this.stage.destroy(options);
        this.renderer.destroy();
        this._world._destroy();
        this.engine.destroyApplication();
        this.engine.terminateAllThreads?.();
        if (rendererOptions === true || (typeof rendererOptions === 'object' && rendererOptions.removeView)) canvas.remove();
    }
}
