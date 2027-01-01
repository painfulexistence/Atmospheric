export enum UPDATE_PRIORITY {
    INTERACTION = 50,
    HIGH = 25,
    NORMAL = 0,
    LOW = -25,
    UTILITY = -50,
}

// biome-ignore lint/suspicious/noExplicitAny: `this` is whatever was given as the context.
export type TickerCallback<T = any> = (this: T, ticker: Ticker) => unknown;

interface Listener {
    callback: TickerCallback;
    context: unknown;
    priority: number;
    once: boolean;
    removed: boolean;
}

/** Calls its listeners once a frame, those of a higher priority first. */
export class Ticker {
    /** Frames per millisecond that `deltaTime` counts as 1. */
    static targetFPMS = 0.06;
    private static _shared: Ticker | null = null;
    private static _system: Ticker | null = null;

    /** Starts as soon as something is added. */
    autoStart = false;
    /** Time since the last frame in sixtieths of a second. */
    deltaTime = 1;
    deltaMS = 1 / Ticker.targetFPMS;
    /** The same without `speed` and the limit of `minFPS`. */
    elapsedMS = 1 / Ticker.targetFPMS;
    lastTime = -1;
    speed = 1;
    started = false;

    private listeners: Listener[] = [];
    private request: number | null = null;
    private maxElapsedMS = 100;
    private minElapsedMS = 0;
    private lastFrame = -1;
    private isProtected = false;

    static get shared(): Ticker {
        if (!Ticker._shared) {
            Ticker._shared = new Ticker();
            Ticker._shared.autoStart = true;
            Ticker._shared.isProtected = true;
        }
        return Ticker._shared;
    }

    static get system(): Ticker {
        if (!Ticker._system) {
            Ticker._system = new Ticker();
            Ticker._system.autoStart = true;
            Ticker._system.isProtected = true;
        }
        return Ticker._system;
    }

    add<T = any>(callback: TickerCallback<T>, context?: T, priority: number = UPDATE_PRIORITY.NORMAL): this {
        return this.insert(callback, context, priority, false);
    }

    addOnce<T = any>(callback: TickerCallback<T>, context?: T, priority: number = UPDATE_PRIORITY.NORMAL): this {
        return this.insert(callback, context, priority, true);
    }

    private insert(callback: TickerCallback, context: unknown, priority: number, once: boolean): this {
        const entry = { callback, context, priority, once, removed: false };
        // A new list each time: one that is being run must not shift under it.
        const index = this.listeners.findIndex((other) => other.priority < priority);
        this.listeners = this.listeners.slice();
        this.listeners.splice(index === -1 ? this.listeners.length : index, 0, entry);
        if (this.started) this.requestFrame();
        else if (this.autoStart) this.start();
        return this;
    }

    remove<T = any>(callback: TickerCallback<T>, context?: T): this {
        for (const entry of this.listeners) {
            if (entry.callback === callback && entry.context == context) entry.removed = true;
        }
        this.listeners = this.listeners.filter((entry) => !entry.removed);
        if (!this.listeners.length) this.cancelFrame();
        return this;
    }

    get count(): number {
        return this.listeners.length;
    }

    private requestFrame(): void {
        if (this.request !== null || !this.listeners.length) return;
        this.lastTime = this.lastFrame = performance.now();
        this.request = requestAnimationFrame(this.tick);
    }

    private cancelFrame(): void {
        if (this.request !== null) cancelAnimationFrame(this.request);
        this.request = null;
    }

    private readonly tick = (time: number): void => {
        this.request = null;
        if (!this.started) return;
        this.update(time);
        if (this.started && this.request === null && this.listeners.length) {
            this.request = requestAnimationFrame(this.tick);
        }
    };

    start(): void {
        if (this.started) return;
        this.started = true;
        this.requestFrame();
    }

    stop(): void {
        this.started = false;
        this.cancelFrame();
    }

    /** Runs one frame, as if it were `currentTime`. */
    update(currentTime: number = performance.now()): void {
        if (currentTime <= this.lastTime) {
            this.deltaTime = this.deltaMS = this.elapsedMS = 0;
            this.lastTime = currentTime;
            return;
        }
        this.elapsedMS = currentTime - this.lastTime;
        if (this.minElapsedMS) {
            const since = (currentTime - this.lastFrame) | 0;
            if (since < this.minElapsedMS) return;
            this.lastFrame = currentTime - (since % this.minElapsedMS);
        }
        this.deltaMS = Math.min(this.elapsedMS, this.maxElapsedMS) * this.speed;
        this.deltaTime = this.deltaMS * Ticker.targetFPMS;
        for (const entry of this.listeners) {
            if (entry.removed) continue;
            entry.callback.call(entry.context, this);
            if (entry.once) entry.removed = true;
        }
        if (this.listeners.some((entry) => entry.removed)) {
            this.listeners = this.listeners.filter((entry) => !entry.removed);
        }
        this.lastTime = currentTime;
    }

    get FPS(): number {
        return 1000 / this.elapsedMS;
    }

    /** Slower than this, and time itself slows down instead of jumping. */
    get minFPS(): number {
        return 1000 / this.maxElapsedMS;
    }
    set minFPS(fps: number) {
        this.maxElapsedMS = 1 / Math.min(Math.max(0, fps) / 1000, Ticker.targetFPMS);
        if (this.minElapsedMS && fps > this.maxFPS) this.maxFPS = fps;
    }

    /** 0 for as often as the screen refreshes. */
    get maxFPS(): number {
        return this.minElapsedMS ? Math.round(1000 / this.minElapsedMS) : 0;
    }
    set maxFPS(fps: number) {
        if (fps && fps < this.minFPS) this.minFPS = fps;
        this.minElapsedMS = fps ? 1000 / fps : 0;
    }

    destroy(): void {
        if (this.isProtected) return;
        this.stop();
        for (const entry of this.listeners) entry.removed = true;
        this.listeners = [];
    }
}
