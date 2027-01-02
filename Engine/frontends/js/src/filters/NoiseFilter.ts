import { UniformGroup } from '../renderer/UniformGroup.js';
import { Filter, type FilterOptions } from './Filter.js';
import { colorFilterPrograms } from './filterPrograms.js';

const FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform float uNoise;
uniform float uSeed;
uniform sampler2D uTexture;

float rand(vec2 co)
{
    return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

void main(void)
{
    vec4 color = texture(uTexture, vTextureCoord);
    float diff = (rand(gl_FragCoord.xy * uSeed) - 0.5) * uNoise;
    if (color.a > 0.0) color.rgb /= color.a;
    finalColor = vec4((color.rgb + diff) * color.a, color.a);
}
`;

const WGSL = `
struct NoiseUniforms {
    uNoise: f32,
    uSeed: f32,
};
@group(1) @binding(0) var<uniform> noiseUniforms: NoiseUniforms;

fn rand(co: vec2<f32>) -> f32 {
    return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>, @builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    let color = textureSample(uTexture, uSampler, uv);
    let place = position.xy / gfu.uGlobalFrame.zw + gfu.uGlobalFrame.xy / gfu.uGlobalFrame.zw;
    let diff = (rand(place * noiseUniforms.uSeed) - 0.5) * noiseUniforms.uNoise;
    let plain = select(color.rgb, color.rgb / color.a, color.a > 0.0);
    return vec4((plain + diff) * color.a, color.a);
}
`;

export class NoiseFilter extends Filter {
    constructor({ noise = 0.5, seed, ...options }: FilterOptions & { noise?: number; seed?: number } = {}) {
        super({
            ...options,
            ...colorFilterPrograms('noise-filter', FRAGMENT, WGSL),
            resources: {
                noiseUniforms: new UniformGroup({
                    uNoise: { value: noise, type: 'f32' },
                    uSeed: { value: seed ?? Math.random(), type: 'f32' },
                }),
            },
        });
    }

    get noise(): number {
        return this.resources.noiseUniforms.uniforms.uNoise;
    }
    set noise(value: number) {
        this.resources.noiseUniforms.uniforms.uNoise = value;
    }

    get seed(): number {
        return this.resources.noiseUniforms.uniforms.uSeed;
    }
    set seed(value: number) {
        this.resources.noiseUniforms.uniforms.uSeed = value;
    }
}
