import { Matrix } from '../maths/Matrix.js';
import { Point, type PointData } from '../maths/Point.js';
import { UniformGroup } from '../renderer/UniformGroup.js';
import type { Sprite } from '../scene/Sprite.js';
import type { Texture } from '../textures/Texture.js';
import { Filter, type FilterOptions } from './Filter.js';
import type { FilterSystem, RenderSurface } from './FilterSystem.js';
import { spriteFilterPrograms } from './spritePrograms.js';

const FRAGMENT = `in vec2 vTextureCoord;
in vec2 vSpriteCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uMapTexture;
uniform vec4 uInputClamp;
uniform highp vec4 uInputSize;
uniform mat2 uRotation;
uniform vec2 uScale;

void main(void)
{
    vec4 map = texture(uMapTexture, vSpriteCoord);
    vec2 offset = uInputSize.zw * (uRotation * (map.xy - 0.5)) * uScale;
    finalColor = texture(uTexture, clamp(vTextureCoord + offset, uInputClamp.xy, uInputClamp.zw));
}
`;

const WGSL = `
struct DisplacementUniforms {
    uFilterMatrix: mat3x3<f32>,
    uScale: vec2<f32>,
    uRotation: mat2x2<f32>,
};
@group(1) @binding(0) var<uniform> filterUniforms: DisplacementUniforms;
@group(1) @binding(1) var uMapTexture: texture_2d<f32>;
@group(1) @binding(2) var uMapSampler: sampler;

@fragment
fn mainFragment(@location(0) uv: vec2<f32>, @location(1) spriteUv: vec2<f32>) -> @location(0) vec4<f32> {
    let map = textureSample(uMapTexture, uMapSampler, spriteUv);
    let offset = gfu.uInputSize.zw * (filterUniforms.uRotation * (map.xy - 0.5)) * filterUniforms.uScale;
    return textureSample(uTexture, uSampler, clamp(uv + offset, gfu.uInputClamp.xy, gfu.uInputClamp.zw));
}
`;

export interface DisplacementFilterOptions extends FilterOptions {
    sprite: Sprite;
    /** How far the brightest and darkest parts of the map push, in points. */
    scale?: number | PointData;
}

/** Pushes the picture about: red of the sprite's texture sideways, green up and down. */
export class DisplacementFilter extends Filter {
    private readonly sprite: Sprite;

    constructor({ sprite, scale = 20, ...options }: DisplacementFilterOptions) {
        const { source } = sprite.texture;
        super({
            ...options,
            ...spriteFilterPrograms('displacement-filter', FRAGMENT, WGSL),
            resources: {
                filterUniforms: new UniformGroup({
                    uFilterMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
                    uScale: {
                        value: typeof scale === 'number' ? new Point(scale, scale) : new Point(scale.x, scale.y),
                        type: 'vec2<f32>',
                    },
                    uRotation: { value: new Float32Array([1, 0, 0, 1]), type: 'mat2x2<f32>' },
                }),
                uMapTexture: source,
                uMapSampler: source.style,
            },
        });
        this.sprite = sprite;
        sprite.renderable = false;
    }

    get scale(): Point {
        return this.resources.filterUniforms.uniforms.uScale;
    }

    override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
        const { uniforms } = this.resources.filterUniforms;
        const { source } = this.sprite.texture;
        system.calculateSpriteMatrix(uniforms.uFilterMatrix, this.sprite);
        const { a, b, c, d } = this.sprite.worldTransform;
        const width = Math.hypot(a, b);
        const height = Math.hypot(c, d);
        if (width && height) uniforms.uRotation.set([a / width, b / width, c / height, d / height]);
        this.resources.uMapTexture = source;
        this.resources.uMapSampler = source.style;
        system.applyFilter(this, input, output, clear);
    }
}
