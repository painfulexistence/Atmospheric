import { UniformGroup } from '../renderer/UniformGroup.js';
import { Filter, type FilterOptions } from './Filter.js';
import { colorFilterPrograms } from './filterPrograms.js';

const FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform float uAlpha;
uniform sampler2D uTexture;

void main(void)
{
    finalColor = texture(uTexture, vTextureCoord) * uAlpha;
}
`;

const WGSL = `
struct AlphaUniforms {
    uAlpha: f32,
};
@group(1) @binding(0) var<uniform> alphaUniforms: AlphaUniforms;

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    return textureSample(uTexture, uSampler, uv) * alphaUniforms.uAlpha;
}
`;

/** Fades a branch as one picture, so that what overlaps in it does not shine through. */
export class AlphaFilter extends Filter {
    constructor({ alpha = 1, ...options }: FilterOptions & { alpha?: number } = {}) {
        super({
            ...options,
            ...colorFilterPrograms('alpha-filter', FRAGMENT, WGSL),
            resources: { alphaUniforms: new UniformGroup({ uAlpha: { value: alpha, type: 'f32' } }) },
        });
    }

    get alpha(): number {
        return this.resources.alphaUniforms.uniforms.uAlpha;
    }
    set alpha(value: number) {
        this.resources.alphaUniforms.uniforms.uAlpha = value;
    }
}
