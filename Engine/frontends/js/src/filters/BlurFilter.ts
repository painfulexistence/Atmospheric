import type { Texture } from '../textures/Texture.js';
import { TexturePool } from '../textures/TexturePool.js';
import { Filter, type FilterOptions } from './Filter.js';
import type { FilterSystem, RenderSurface } from './FilterSystem.js';
import { FILTER_VERTEX, FILTER_WGSL, filterPrograms } from './filterPrograms.js';

export interface BlurFilterOptions extends FilterOptions {
    /** How far it spreads, in points. */
    strength?: number;
    strengthX?: number;
    strengthY?: number;
    /** How many times it goes over the picture. */
    quality?: number;
    /** Samples in a pass: 5, 7, 9, 11, 13 or 15. */
    kernelSize?: number;
}

/** The weights of half a bell curve, outermost first, by kernel size. */
const KERNELS: Record<number, number[]> = {
    5: [0.153388, 0.221461, 0.250301],
    7: [0.071303, 0.131514, 0.189879, 0.214607],
    9: [0.028532, 0.067234, 0.124009, 0.179044, 0.20236],
    11: [0.0093, 0.028002, 0.065984, 0.121703, 0.175713, 0.198596],
    13: [0.002406, 0.009255, 0.027867, 0.065666, 0.121117, 0.174868, 0.197641],
    15: [0.000489, 0.002403, 0.009246, 0.02784, 0.065602, 0.120999, 0.174697, 0.197448],
};

function blurPrograms(isHorizontal: boolean, size: number): ReturnType<typeof filterPrograms> {
    const half = KERNELS[size];
    if (!half) throw new Error(`BlurFilter: kernelSize must be one of ${Object.keys(KERNELS).join(', ')}`);
    const taps = Array.from({ length: size }, (_, i) => ({
        i,
        weight: half[Math.min(i, size - 1 - i)]!,
        // With a point: GLSL does not turn whole numbers into others.
        step: `${i - (size >> 1)}.0`,
    }));
    const along = (step: string): string => (isHorizontal ? `vec2(${step} * size, 0.0)` : `vec2(0.0, ${step} * size)`);

    const vertex = `${FILTER_VERTEX.replace('out vec2 vTextureCoord;', `out vec2 vTap[${size}];\nuniform float uStrength;`)}
void main(void)
{
    gl_Position = filterVertexPosition();
    vec2 center = filterTextureCoord();
    float size = uInputSize.${isHorizontal ? 'z' : 'w'} * uStrength;
${taps.map(({ i, step }) => `    vTap[${i}] = center + ${along(step)};`).join('\n')}
}
`;
    const fragment = `in vec2 vTap[${size}];
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputClamp;

void main(void)
{
    vec4 sum = vec4(0.0);
${taps.map(({ i, weight }) => `    sum += texture(uTexture, clamp(vTap[${i}], uInputClamp.xy, uInputClamp.zw)) * ${weight};`).join('\n')}
    finalColor = sum;
}
`;
    const wgsl = `${FILTER_WGSL}
struct BlurUniforms {
    uStrength: f32,
};
@group(1) @binding(0) var<uniform> blurUniforms: BlurUniforms;

struct VSOutput {
    @builtin(position) position: vec4<f32>,
${taps.map(({ i }) => `    @location(${i}) tap${i}: vec2<f32>,`).join('\n')}
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
    let center = filterTextureCoord(aPosition);
    let size = gfu.uInputSize.${isHorizontal ? 'z' : 'w'} * blurUniforms.uStrength;
    return VSOutput(
        filterVertexPosition(aPosition),
${taps.map(({ step }) => `        center + ${along(step)},`).join('\n')}
    );
}

@fragment
fn mainFragment(in: VSOutput) -> @location(0) vec4<f32> {
    var sum = vec4(0.0);
${taps
    .map(({ i, weight }) => `    sum += textureSample(uTexture, uSampler, clamp(in.tap${i}, gfu.uInputClamp.xy, gfu.uInputClamp.zw)) * ${weight};`)
    .join('\n')}
    return sum;
}
`;
    return filterPrograms(`blur-${isHorizontal ? 'horizontal' : 'vertical'}`, vertex, fragment, wgsl);
}

/** Blurs along one axis. */
export class BlurFilterPass extends Filter {
    strength = 0;
    quality: number;

    constructor({
        horizontal,
        strength = 8,
        quality = 4,
        kernelSize = 5,
        ...options
    }: BlurFilterOptions & { horizontal: boolean }) {
        super({
            ...options,
            ...blurPrograms(horizontal, kernelSize),
            resources: { blurUniforms: { uStrength: { value: 0, type: 'f32' } } },
        });
        this.quality = quality;
        this.blur = strength;
    }

    get blur(): number {
        return this.strength;
    }
    set blur(value: number) {
        this.padding = 1 + Math.abs(value) * 2;
        this.strength = value;
    }

    override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
        const { uniforms } = this.resources.blurUniforms;
        // Each pass spreads half as far as the one before. The squares of what blurs
        // in a row add up, so the first one starts at what makes them `strength`.
        let sum = 0;
        for (let i = 0; i < this.quality; i++) sum += 0.25 ** i;
        uniforms.uStrength = this.strength / Math.sqrt(sum);

        const spare = this.quality > 1 ? TexturePool.getSameSizeTexture(input) : null;
        let from = input;
        let to = spare!;
        this._state.blend = false;
        for (let i = 1; i < this.quality; i++) {
            system.applyFilter(this, from, to, true);
            [from, to] = [to, from];
            uniforms.uStrength *= 0.5;
        }
        this._state.blend = true;
        system.applyFilter(this, from, output, clear);
        if (spare) TexturePool.returnTexture(spare);
    }
}

export class BlurFilter extends Filter {
    readonly blurXFilter: BlurFilterPass;
    readonly blurYFilter: BlurFilterPass;
    private _repeatEdgePixels = false;

    constructor({ strength = 8, strengthX, strengthY, quality, kernelSize, ...options }: BlurFilterOptions = {}) {
        super(options);
        this.blurXFilter = new BlurFilterPass({ ...options, quality, kernelSize, horizontal: true });
        this.blurYFilter = new BlurFilterPass({ ...options, quality, kernelSize, horizontal: false });
        this.strengthX = strengthX ?? strength;
        this.strengthY = strengthY ?? strength;
    }

    override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
        const { blurXFilter: x, blurYFilter: y } = this;
        const last = y.strength ? y : x;
        last.blendMode = this.blendMode;
        if (!x.strength || !y.strength) {
            last.apply(system, input, output, clear);
            return;
        }
        const between = TexturePool.getSameSizeTexture(input);
        x.blendMode = 'normal';
        x.apply(system, input, between, true);
        y.apply(system, between, output, clear);
        TexturePool.returnTexture(between);
    }

    private updatePadding(): void {
        const furthest = Math.max(Math.abs(this.strengthX), Math.abs(this.strengthY));
        this.padding = this._repeatEdgePixels ? 0 : furthest * 2;
    }

    get strength(): number {
        if (this.strengthX !== this.strengthY) {
            throw new Error("BlurFilter's strengthX and strengthY are different");
        }
        return this.strengthX;
    }
    set strength(value: number) {
        this.strengthX = value;
        this.strengthY = value;
    }

    get strengthX(): number {
        return this.blurXFilter.blur;
    }
    set strengthX(value: number) {
        this.blurXFilter.blur = value;
        this.updatePadding();
    }

    get strengthY(): number {
        return this.blurYFilter.blur;
    }
    set strengthY(value: number) {
        this.blurYFilter.blur = value;
        this.updatePadding();
    }

    get quality(): number {
        return this.blurXFilter.quality;
    }
    set quality(value: number) {
        this.blurXFilter.quality = value;
        this.blurYFilter.quality = value;
    }

    /** Smears the edges outward instead of fading them. */
    get repeatEdgePixels(): boolean {
        return this._repeatEdgePixels;
    }
    set repeatEdgePixels(value: boolean) {
        this._repeatEdgePixels = value;
        this.updatePadding();
    }

    // The names before PixiJS 8.3.
    get blur(): number {
        return this.strength;
    }
    set blur(value: number) {
        this.strength = value;
    }
    get blurX(): number {
        return this.strengthX;
    }
    set blurX(value: number) {
        this.strengthX = value;
    }
    get blurY(): number {
        return this.strengthY;
    }
    set blurY(value: number) {
        this.strengthY = value;
    }
}
