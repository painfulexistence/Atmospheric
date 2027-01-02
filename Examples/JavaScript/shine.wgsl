struct GlobalFilterUniforms {
    uInputSize: vec4<f32>,
    uInputPixel: vec4<f32>,
    uInputClamp: vec4<f32>,
    uOutputFrame: vec4<f32>,
    uGlobalFrame: vec4<f32>,
    uOutputTexture: vec4<f32>,
};
struct ShineUniforms {
    uPlace: f32,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> shine: ShineUniforms;

struct VSOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) place: vec2<f32>, // 0 to 1 over what is filtered
};

@vertex
fn vertexMain(@location(0) aPosition: vec2<f32>) -> VSOutput {
    var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
    position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
    return VSOutput(vec4(position, 0.0, 1.0), aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw), aPosition);
}

@fragment
fn fragmentMain(in: VSOutput) -> @location(0) vec4<f32> {
    let color = textureSample(uTexture, uSampler, in.uv);
    let light = 1.0 - smoothstep(0.0, 0.25, abs(in.place.x - in.place.y * 0.3 - shine.uPlace));
    return color + vec4(1.0, 0.9, 0.4, 0.0) * light * 0.6 * color.a;
}
