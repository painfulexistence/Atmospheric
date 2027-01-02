import { Shader, type ShaderFromOptions, type ShaderOptions, programsFrom } from '../renderer/Shader.js';
import { State } from '../renderer/State.js';
import type { BlendMode } from '../scene/Container.js';
import type { Texture } from '../textures/Texture.js';
import { warnOnce } from '../utils.js';
import type { FilterSystem, RenderSurface } from './FilterSystem.js';

export interface FilterOptions extends ShaderOptions {
    blendMode?: BlendMode;
    /** Pixels for each point, or 'inherit' for as many as the canvas has. */
    resolution?: number | 'inherit';
    /** Points added around what is filtered, for filters that spread out. */
    padding?: number;
    antialias?: boolean | 'on' | 'off' | 'inherit';
    blendRequired?: boolean;
    /** Leave out what is off the screen. */
    clipToViewport?: boolean;
}

/** A shader that runs over the picture of a container: `container.filters = [filter]`. */
export class Filter extends Shader {
    static defaultOptions: Required<Omit<FilterOptions, keyof ShaderOptions>> = {
        blendMode: 'normal',
        resolution: 1,
        padding: 0,
        antialias: 'off',
        blendRequired: false,
        clipToViewport: true,
    };

    enabled = true;
    resolution: number | 'inherit';
    padding: number;
    antialias: 'on' | 'off' | 'inherit';
    blendRequired: boolean;
    clipToViewport: boolean;
    readonly _state = State.for2d();

    constructor(options: FilterOptions = {}) {
        super(options);
        const all = { ...Filter.defaultOptions, ...options };
        this.blendMode = all.blendMode;
        this.resolution = all.resolution;
        this.padding = all.padding;
        this.antialias = typeof all.antialias === 'boolean' ? (all.antialias ? 'on' : 'off') : all.antialias;
        this.blendRequired = all.blendRequired;
        this.clipToViewport = all.clipToViewport;
        if (this.blendRequired) warnOnce('Filters cannot read what is behind them: uBackTexture stays empty.');
    }

    get blendMode(): BlendMode {
        return this._state.blendMode;
    }
    set blendMode(value: BlendMode) {
        this._state.blendMode = value;
    }

    /** Draws `input` to `output`. Override it for filters of several passes. */
    apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
        system.applyFilter(this, input, output, clear);
    }

    static override from({ gl, gpu, ...options }: ShaderFromOptions & FilterOptions): Filter {
        return new Filter({ ...options, ...programsFrom({ gl, gpu }) });
    }
}
