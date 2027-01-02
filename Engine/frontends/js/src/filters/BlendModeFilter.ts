import { UniformGroup } from '../renderer/UniformGroup.js';
import { Texture } from '../textures/Texture.js';
import { Filter } from './Filter.js';
import { colorFilterPrograms } from './filterPrograms.js';

const FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform float uBlend;
uniform sampler2D uTexture;
uniform sampler2D uBackTexture;

{FUNCTIONS}

void main(void)
{
    vec4 back = texture(uBackTexture, vTextureCoord);
    vec4 front = texture(uTexture, vTextureCoord);
    float blendedAlpha = front.a + back.a * (1.0 - front.a);
    {MAIN}
}
`;

const WGSL = `
@group(0) @binding(3) var uBackTexture: texture_2d<f32>;

struct BlendUniforms {
    uBlend: f32,
};
@group(1) @binding(0) var<uniform> blendUniforms: BlendUniforms;

{FUNCTIONS}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    var back = textureSample(uBackTexture, uSampler, uv);
    var front = textureSample(uTexture, uSampler, uv);
    var blendedAlpha = front.a + back.a * (1.0 - front.a);
    var out = vec4<f32>(0.0);
    {MAIN}
    return out;
}
`;

interface BlendCode {
    functions: string;
    /** Sets `finalColor` (GLSL) or `out` (WGSL) from `back`, `front` and `blendedAlpha`. */
    main: string;
}

export interface BlendModeFilterOptions {
    gl: BlendCode;
    gpu: BlendCode;
}

const fill = (template: string, { functions, main }: BlendCode): string =>
    template.replace('{FUNCTIONS}', () => functions).replace('{MAIN}', () => main);

/** A filter that mixes a picture with what is behind it. */
export class BlendModeFilter extends Filter {
    constructor({ gl, gpu }: BlendModeFilterOptions) {
        super({
            ...colorFilterPrograms('blend-mode', fill(FRAGMENT, gl), fill(WGSL, gpu)),
            blendRequired: true,
            resources: {
                blendUniforms: new UniformGroup({ uBlend: { value: 1, type: 'f32' } }),
                uBackTexture: Texture.EMPTY,
            },
        });
    }
}

// ── The blend modes ───────────────────────────────────────────────────────

/** `f` is a number and `v` a colour, in the signatures below. */
const TYPES = { gl: { f: 'float', v: 'vec3' }, gpu: { f: 'f32', v: 'vec3<f32>' } };
type Type = 'f' | 'v';

/** One function in both languages, from a body that means the same in either. */
function both(name: string, parameters: Record<string, Type>, result: Type, body: string): [gl: string, gpu: string] {
    const gl = Object.entries(parameters).map(([parameter, type]) => `${TYPES.gl[type]} ${parameter}`);
    const gpu = Object.entries(parameters).map(([parameter, type]) => `${parameter}: ${TYPES.gpu[type]}`);
    return [
        `${TYPES.gl[result]} ${name}(${gl.join(', ')}) { ${body} }`,
        `fn ${name}(${gpu.join(', ')}) -> ${TYPES.gpu[result]} { ${body} }`,
    ];
}

// `b` is a channel of what is behind and `s` of what is drawn. Nothing is divided by 0.
const channel = { b: 'f', s: 'f' } as const;
const SHARED = [
    both('burn', channel, 'f', 'if (s <= 0.0) { return 0.0; } return max(1.0 - (1.0 - b) / s, 0.0);'),
    both('dodge', channel, 'f', 'if (b <= 0.0) { return 0.0; } if (s >= 1.0) { return 1.0; } return b / (1.0 - s);'),
    both('least', { c: 'v' }, 'f', 'return min(c.r, min(c.g, c.b));'),
    both('most', { c: 'v' }, 'f', 'return max(c.r, max(c.g, c.b));'),
    both('luminosity', { c: 'v' }, 'f', 'return dot(c, vec3(0.3, 0.59, 0.11));'),
    // Brings a colour back into range without changing how bright it is.
    both(
        'clipped',
        { c: 'v', l: 'f', low: 'f', high: 'f' },
        'v',
        `if (low < 0.0 && high > 1.0) { return mix(vec3(l), c, (l / (l - low)) * ((1.0 - l) / (high - l))); }
    if (low < 0.0) { return mix(vec3(l), c, l / (l - low)); }
    if (high > 1.0) { return mix(vec3(l), c, (1.0 - l) / (high - l)); }
    return c;`,
    ),
    both('moved', { c: 'v', l: 'f' }, 'v', 'return clipped(c, l, least(c), most(c));'),
    both('withLuminosity', { c: 'v', l: 'f' }, 'v', 'return moved(c + vec3(l - luminosity(c)), l);'),
    both(
        'stretched',
        { c: 'v', s: 'f' },
        'v',
        'if (most(c) <= least(c)) { return vec3(0.0); } return (c - vec3(least(c))) * (s / (most(c) - least(c)));',
    ),
    // PixiJS mixes up the channels of two of the six orders they can be in, and so do we.
    both(
        'withSaturation',
        { c: 'v', s: 'f' },
        'v',
        `if (c.g <= c.b && c.g < c.r && c.r > c.b) { return stretched(c, s).brg; }
    if (c.b < c.r && c.b < c.g && c.r <= c.g) { return stretched(c, s).gbr; }
    return stretched(c, s);`,
    ),
];

/** How each mode mixes one channel. */
const CHANNELS: Record<string, string> = {
    'color-burn': 'return burn(b, s);',
    'color-dodge': 'return dodge(b, s);',
    darken: 'return min(b, s);',
    difference: 'return abs(b - s);',
    divide: 'if (s <= 0.0) { return 1.0; } return clamp(b / s, 0.0, 1.0);',
    exclusion: 'return b + s - 2.0 * b * s;',
    'hard-light': 'if (s < 0.5) { return 2.0 * b * s; } return 1.0 - 2.0 * (1.0 - b) * (1.0 - s);',
    'hard-mix': 'return step(1.0, b + s);',
    lighten: 'return max(b, s);',
    'linear-burn': 'return max(b + s - 1.0, 0.0);',
    'linear-dodge': 'return min(b + s, 1.0);',
    // As PixiJS has it, which is darker than elsewhere where `s` is above a half.
    'linear-light': 'if (s <= 0.5) { return max(b + 2.0 * s - 1.0, 0.0); } return max(b + 2.0 * s - 2.0, 0.0);',
    negation: 'return 1.0 - abs(1.0 - b - s);',
    overlay: 'if (b < 0.5) { return 2.0 * b * s; } return 1.0 - 2.0 * (1.0 - b) * (1.0 - s);',
    'pin-light': 'if (s <= 0.5) { return min(b, 2.0 * s); } return max(b, 2.0 * (s - 0.5));',
    'soft-light':
        'if (s < 0.5) { return 2.0 * b * s + b * b * (1.0 - 2.0 * s); } return sqrt(b) * (2.0 * s - 1.0) + 2.0 * b * (1.0 - s);',
    subtract: 'return max(b - s, 0.0);',
    'vivid-light': 'if (s < 0.5) { return burn(b, 2.0 * s); } return min(dodge(b, 2.0 * (s - 0.5)), 1.0);',
};

/** Those that look at the colour as a whole. */
const COLORS: Record<string, string> = {
    color: 'return withLuminosity(s, luminosity(b));',
    luminosity: 'return withLuminosity(b, luminosity(s));',
    saturation: 'return withLuminosity(withSaturation(b, most(s) - least(s)), luminosity(b));',
};

/** The modes that the GPU cannot do by itself: these have to see what is behind. */
export const isShaderBlendMode = (mode: string): boolean => mode in CHANNELS || mode in COLORS;

/** The options for a BlendModeFilter that does one of them. */
export function blendModeOptions(mode: string): BlendModeFilterOptions {
    const mixed = CHANNELS[mode]
        ? [
              both('mixChannel', channel, 'f', CHANNELS[mode]!),
              both(
                  'mixed',
                  { b: 'v', s: 'v' },
                  'v',
                  'return vec3(mixChannel(b.r, s.r), mixChannel(b.g, s.g), mixChannel(b.b, s.b));',
              ),
          ]
        : [both('mixed', { b: 'v', s: 'v' }, 'v', COLORS[mode]!)];
    const functions = [...SHARED, ...mixed];
    const result = 'mixed(back.rgb, front.rgb) * front.a + back.rgb * (1.0 - front.a), blendedAlpha';
    return {
        gl: {
            functions: functions.map(([gl]) => gl).join('\n'),
            main: `finalColor = vec4(${result}) * uBlend;`,
        },
        gpu: {
            functions: functions.map(([, gpu]) => gpu).join('\n'),
            main: `out = vec4<f32>(${result}) * blendUniforms.uBlend;`,
        },
    };
}

const made = new Map<string, BlendModeFilter>();

/** The filter for one of those modes. */
export function blendModeFilter(mode: string): BlendModeFilter {
    let filter = made.get(mode);
    if (!filter) made.set(mode, (filter = new BlendModeFilter(blendModeOptions(mode))));
    return filter;
}
