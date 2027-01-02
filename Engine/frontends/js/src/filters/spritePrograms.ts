import { FILTER_VERTEX, FILTER_WGSL, filterPrograms } from './filterPrograms.js';

const VERTEX = `${FILTER_VERTEX}
out vec2 vSpriteCoord;
uniform mat3 uFilterMatrix;

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
    vSpriteCoord = (uFilterMatrix * vec3(vTextureCoord, 1.0)).xy;
}
`;

const WGSL = `
struct VSOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) spriteUv: vec2<f32>,
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
    let uv = filterTextureCoord(aPosition);
    let spriteUv = (filterUniforms.uFilterMatrix * vec3(uv, 1.0)).xy;
    return VSOutput(filterVertexPosition(aPosition), uv, spriteUv);
}
`;

/**
 * For a filter that lays a sprite's picture over its input. Its uniforms are the
 * group `filterUniforms`, with the place of the sprite as `uFilterMatrix`.
 */
export function spriteFilterPrograms(name: string, fragment: string, wgsl: string): ReturnType<typeof filterPrograms> {
    return filterPrograms(name, VERTEX, fragment, FILTER_WGSL + wgsl + WGSL);
}
