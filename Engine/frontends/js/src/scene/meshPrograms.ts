import { programsFrom } from '../renderer/Shader.js';

const VERTEX = `in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform mat3 uTextureMatrix;

void main(void)
{
    mat3 place = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((place * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vUV = (uTextureMatrix * vec3(aUV, 1.0)).xy;
}
`;

const FRAGMENT = `in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uColor;

void main(void)
{
    finalColor = texture(uTexture, vUV) * uColor;
}
`;

const WGSL = `struct GlobalUniforms {
    uProjectionMatrix: mat3x3<f32>,
    uWorldTransformMatrix: mat3x3<f32>,
    uWorldColorAlpha: vec4<f32>,
    uResolution: vec2<f32>,
}
struct LocalUniforms {
    uTransformMatrix: mat3x3<f32>,
    uColor: vec4<f32>,
    uRound: f32,
}
struct TextureUniforms {
    uTextureMatrix: mat3x3<f32>,
}
@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;
@group(1) @binding(0) var<uniform> localUniforms: LocalUniforms;
@group(2) @binding(0) var uTexture: texture_2d<f32>;
@group(2) @binding(1) var uSampler: sampler;
@group(2) @binding(2) var<uniform> textureUniforms: TextureUniforms;

struct VSOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>, @location(1) aUV: vec2<f32>) -> VSOutput {
    let toStage = globalUniforms.uProjectionMatrix * globalUniforms.uWorldTransformMatrix;
    let position = toStage * localUniforms.uTransformMatrix * vec3<f32>(aPosition, 1.0);
    let uv = textureUniforms.uTextureMatrix * vec3<f32>(aUV, 1.0);
    return VSOutput(vec4<f32>(position.xy, 0.0, 1.0), uv.xy);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    return textureSample(uTexture, uSampler, uv) * localUniforms.uColor;
}
`;

/** Shows a texture on a mesh, wherever in its source that is. */
export const meshPrograms = programsFrom({
    gl: { vertex: VERTEX, fragment: FRAGMENT, name: 'mesh' },
    gpu: {
        vertex: { source: WGSL, entryPoint: 'mainVertex' },
        fragment: { source: WGSL, entryPoint: 'mainFragment' },
    },
});
