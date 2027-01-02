import { Matrix } from '../maths/Matrix.js';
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
uniform sampler2D uMaskTexture;
uniform vec4 uMaskClamp;
uniform vec2 uMode;

void main(void)
{
    vec4 mask = texture(uMaskTexture, vSpriteCoord);
    vec2 inside = step(uMaskClamp.xy, vSpriteCoord) * step(vSpriteCoord, uMaskClamp.zw);
    float a = mix(mask.r * mask.a, mask.a, uMode.x) * inside.x * inside.y;
    finalColor = texture(uTexture, vTextureCoord) * mix(a, 1.0 - a, uMode.y);
}
`;

const WGSL = `
struct MaskUniforms {
    uFilterMatrix: mat3x3<f32>,
    uMaskClamp: vec4<f32>,
    uMode: vec2<f32>,
};
@group(1) @binding(0) var<uniform> filterUniforms: MaskUniforms;
@group(1) @binding(1) var uMaskTexture: texture_2d<f32>;
@group(1) @binding(2) var uMaskSampler: sampler;

@fragment
fn mainFragment(@location(0) uv: vec2<f32>, @location(1) spriteUv: vec2<f32>) -> @location(0) vec4<f32> {
    let mask = textureSample(uMaskTexture, uMaskSampler, spriteUv);
    let limits = filterUniforms.uMaskClamp;
    let inside = step(limits.xy, spriteUv) * step(spriteUv, limits.zw);
    let a = mix(mask.r * mask.a, mask.a, filterUniforms.uMode.x) * inside.x * inside.y;
    return textureSample(uTexture, uSampler, uv) * mix(a, 1.0 - a, filterUniforms.uMode.y);
}
`;

/** Shows a branch as far as a sprite's picture is bright (or opaque) there. */
export class MaskFilter extends Filter {
    sprite: Sprite;
    inverse: boolean;
    channel: 'red' | 'alpha';

    constructor({
        sprite,
        inverse = false,
        channel = 'red',
        ...options
    }: FilterOptions & { sprite: Sprite; inverse?: boolean; channel?: 'red' | 'alpha' }) {
        super({
            resolution: 'inherit',
            clipToViewport: false,
            ...options,
            ...spriteFilterPrograms('mask-filter', FRAGMENT, WGSL),
            resources: {
                filterUniforms: new UniformGroup({
                    uFilterMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
                    uMaskClamp: { type: 'vec4<f32>' },
                    uMode: { type: 'vec2<f32>' },
                }),
            },
        });
        this.sprite = sprite;
        this.inverse = inverse;
        this.channel = channel;
    }

    override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
        const { uniforms } = this.resources.filterUniforms;
        const { texture } = this.sprite;
        const { source, uvs, frame, orig, trim } = texture;
        const matrix = system.calculateSpriteMatrix(uniforms.uFilterMatrix, this.sprite);
        // From the whole picture to the part of it that is there, and on to its place in the source.
        if (trim) matrix.translate(-trim.x / orig.width, -trim.y / orig.height).scale(orig.width / trim.width, orig.height / trim.height);
        matrix.prepend(
            new Matrix(uvs.x1 - uvs.x0, uvs.y1 - uvs.y0, uvs.x3 - uvs.x0, uvs.y3 - uvs.y0, uvs.x0, uvs.y0),
        );
        // Half a pixel in, so that nothing next to the picture is read. A tiny one has no room for that.
        const margin = texture.width < 10 ? 0 : 0.5 / source.resolution;
        uniforms.uMaskClamp.set([
            (frame.x + margin) / source.width,
            (frame.y + margin) / source.height,
            (frame.x + frame.width - margin) / source.width,
            (frame.y + frame.height - margin) / source.height,
        ]);
        uniforms.uMode.set([this.channel === 'alpha' ? 1 : 0, this.inverse ? 1 : 0]);
        this.resources.uMaskTexture = source;
        this.resources.uMaskSampler = source.style;
        system.applyFilter(this, input, output, clear);
    }
}
