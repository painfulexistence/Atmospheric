import { GlProgram, GpuProgram } from '../renderer/programs.js';

/** The corners of a filter: over its output, and with the matching place in its input. */
export const FILTER_VERTEX = `in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void)
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

/** The same in WGSL, with what every filter is given. */
export const FILTER_WGSL = `struct GlobalFilterUniforms {
    uInputSize: vec4<f32>,
    uInputPixel: vec4<f32>,
    uInputClamp: vec4<f32>,
    uOutputFrame: vec4<f32>,
    uGlobalFrame: vec4<f32>,
    uOutputTexture: vec4<f32>,
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;

fn filterVertexPosition(aPosition: vec2<f32>) -> vec4<f32> {
    var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
    position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

fn filterTextureCoord(aPosition: vec2<f32>) -> vec2<f32> {
    return aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw);
}
`;

const PLAIN_GLSL = `${FILTER_VERTEX}
void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
}
`;

const PLAIN_WGSL = `${FILTER_WGSL}
struct VSOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
    return VSOutput(filterVertexPosition(aPosition), filterTextureCoord(aPosition));
}
`;

/** Both programs of a filter; the WGSL source holds both of its stages. */
export function filterPrograms(
    name: string,
    vertex: string,
    fragment: string,
    wgsl: string,
): { glProgram: GlProgram; gpuProgram: GpuProgram } {
    return {
        glProgram: GlProgram.from({ vertex, fragment, name }),
        gpuProgram: GpuProgram.from({
            vertex: { source: wgsl, entryPoint: 'mainVertex' },
            fragment: { source: wgsl, entryPoint: 'mainFragment' },
        }),
    };
}

/** The same, for a filter that only changes colours: `wgsl` has just its own uniforms and `mainFragment`. */
export function colorFilterPrograms(name: string, fragment: string, wgsl: string): ReturnType<typeof filterPrograms> {
    return filterPrograms(name, PLAIN_GLSL, fragment, PLAIN_WGSL + wgsl);
}
