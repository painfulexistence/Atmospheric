import { Color, type ColorSource } from '../Color.js';
import { UniformGroup } from '../renderer/UniformGroup.js';
import { Filter, type FilterOptions } from './Filter.js';
import { colorFilterPrograms } from './filterPrograms.js';

const row = (name: string, at: (i: number) => string, first: number): string =>
    `dot(vec4(${[0, 1, 2, 3].map((i) => at(first + i)).join(', ')}), ${name}) + ${at(first + 4)}`;
const rows = (at: (i: number) => string): string => [0, 5, 10, 15].map((first) => row('color', at, first)).join(',\n        ');

const FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform float uColorMatrix[20];
uniform float uAlpha;
uniform sampler2D uTexture;

void main(void)
{
    vec4 color = texture(uTexture, vTextureCoord);
    if (uAlpha == 0.0) {
        finalColor = color;
        return;
    }
    if (color.a > 0.0) color.rgb /= color.a;
    vec4 result = vec4(
        ${rows((i) => `uColorMatrix[${i}]`)}
    );
    finalColor = vec4(mix(color.rgb, result.rgb, uAlpha) * result.a, result.a);
}
`;

const WGSL = `
struct ColorMatrixUniforms {
    uColorMatrix: array<vec4<f32>, 5>,
    uAlpha: f32,
};
@group(1) @binding(0) var<uniform> colorMatrixUniforms: ColorMatrixUniforms;

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    var color = textureSample(uTexture, uSampler, uv);
    if (colorMatrixUniforms.uAlpha == 0.0) { return color; }
    if (color.a > 0.0) { color = vec4(color.rgb / color.a, color.a); }
    let m = colorMatrixUniforms.uColorMatrix;
    let result = vec4(
        ${rows((i) => `m[${i >> 2}][${i & 3}]`)}
    );
    return vec4(mix(color.rgb, result.rgb, colorMatrixUniforms.uAlpha) * result.a, result.a);
}
`;

/** Four rows of five: how much of red, green, blue and alpha, and how much on top. */
export type ColorMatrix = ArrayLike<number>;

const scaled = (r: number, g: number, b: number): number[] => [r, 0, 0, 0, 0, 0, g, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0];
/** The three rows of the colours; alpha stays. */
const colors = (...values: number[]): number[] => [...values, 0, 0, 0, 1, 0];

// biome-ignore format: a row of the matrix on each line.
const LOOKS = {
    blackAndWhite: colors(
        0.3, 0.6, 0.1, 0, 0,
        0.3, 0.6, 0.1, 0, 0,
        0.3, 0.6, 0.1, 0, 0),
    negative: colors(
        -1, 0, 0, 1, 0,
        0, -1, 0, 1, 0,
        0, 0, -1, 1, 0),
    sepia: colors(
        0.393, 0.7689999, 0.18899999, 0, 0,
        0.349, 0.6859999, 0.16799999, 0, 0,
        0.272, 0.5339999, 0.13099999, 0, 0),
    technicolor: colors(
        1.9125277891456083, -0.8545344976951645, -0.09155508482755585, 0, 0.046249425232852304,
        -0.3087833385928097, 1.7658908555458428, -0.10601743074722245, 0, -0.2758903984886823,
        -0.231103377548616, -0.7501899197440212, 1.847597816108189, 0, 0.12137623870388682),
    polaroid: colors(
        1.438, -0.062, -0.062, 0, 0,
        -0.122, 1.378, -0.122, 0, 0,
        -0.016, -0.016, 1.483, 0, 0),
    toBGR: colors(
        0, 0, 1, 0, 0,
        0, 1, 0, 0, 0,
        1, 0, 0, 0, 0),
    kodachrome: colors(
        1.1285582396593525, -0.3967382283601348, -0.03992559172921793, 0, 0.24991995145868634,
        -0.16404339962244616, 1.0835251566291304, -0.05498805115633132, 0, 0.09698983488904393,
        -0.16786010706155763, -0.5603416277695248, 1.6014850761964943, 0, 0.13972481597886063),
    browni: colors(
        0.5997023498159715, 0.34553243048391263, -0.2708298674538042, 0, 0.1860075629647401,
        -0.037703249837783157, 0.8609577587992641, 0.15059552388459913, 0, -0.14497417640467167,
        0.24113635128153335, -0.07441037908422492, 0.44972182064877153, 0, -0.029655197167024642),
    vintage: colors(
        0.6279345635605994, 0.3202183420819367, -0.03965408211312453, 0, 0.037848179746251466,
        0.02578397704808868, 0.6441188644374771, 0.03259127616149294, 0, 0.029265996770472907,
        0.0466055556782719, -0.0851232987247891, 0.5241648018700465, 0, 0.020232119953863904),
    lsd: colors(
        2, -0.4, 0.5, 0, 0,
        -0.5, 2, -0.4, 0, 0,
        -0.4, -0.5, 3, 0, 0),
};

/**
 * Turns colours into others: brighter, grey, older. Each look replaces the last one,
 * or with `multiply` comes on top of it.
 */
export class ColorMatrixFilter extends Filter {
    constructor(options: FilterOptions = {}) {
        super({
            ...options,
            ...colorFilterPrograms('color-matrix-filter', FRAGMENT, WGSL),
            resources: {
                colorMatrixUniforms: new UniformGroup({
                    uColorMatrix: { value: scaled(1, 1, 1), type: 'f32', size: 20 },
                    uAlpha: { value: 1, type: 'f32' },
                }),
            },
        });
    }

    get matrix(): ColorMatrix {
        return this.resources.colorMatrixUniforms.uniforms.uColorMatrix;
    }
    set matrix(value: ColorMatrix) {
        this.resources.colorMatrixUniforms.uniforms.uColorMatrix = value;
    }

    /** How much of the change to show, 0 to 1. */
    get alpha(): number {
        return this.resources.colorMatrixUniforms.uniforms.uAlpha;
    }
    set alpha(value: number) {
        this.resources.colorMatrixUniforms.uniforms.uAlpha = value;
    }

    private load(matrix: number[], multiply = false): void {
        if (!multiply) {
            this.matrix = [...matrix];
            return;
        }
        const before = this.matrix;
        this.matrix = matrix.map((own, i) => {
            const first = i - (i % 5);
            let sum = i % 5 === 4 ? own : 0;
            for (let k = 0; k < 4; k++) sum += matrix[first + k]! * before[k * 5 + (i % 5)]!;
            return sum;
        });
    }

    reset(): void {
        this.load(scaled(1, 1, 1));
    }
    brightness(value: number, multiply?: boolean): void {
        this.load(scaled(value, value, value), multiply);
    }
    tint(color: ColorSource, multiply?: boolean): void {
        const { red, green, blue } = new Color(color);
        this.load(scaled(red, green, blue), multiply);
    }
    greyscale(scale: number, multiply?: boolean): void {
        const grey = [scale, scale, scale, 0, 0];
        this.load(colors(...grey, ...grey, ...grey), multiply);
    }
    grayscale(scale: number, multiply?: boolean): void {
        this.greyscale(scale, multiply);
    }
    /** Turns every colour around the wheel, by degrees. */
    hue(rotation: number, multiply?: boolean): void {
        const angle = (rotation / 180) * Math.PI;
        const cos = Math.cos(angle);
        const same = cos + (1 - cos) / 3;
        const less = (1 - cos) / 3 - Math.sqrt(1 / 3) * Math.sin(angle);
        const more = (1 - cos) / 3 + Math.sqrt(1 / 3) * Math.sin(angle);
        this.load(colors(same, less, more, 0, 0, more, same, less, 0, 0, less, more, same, 0, 0), multiply);
    }
    contrast(amount: number, multiply?: boolean): void {
        const v = amount + 1;
        const o = -0.5 * amount;
        this.load(colors(v, 0, 0, 0, o, 0, v, 0, 0, o, 0, 0, v, 0, o), multiply);
    }
    saturate(amount = 0, multiply?: boolean): void {
        const x = (amount * 2) / 3 + 1;
        const y = (x - 1) * -0.5;
        this.load(colors(x, y, y, 0, 0, y, x, y, 0, 0, y, y, x, 0, 0), multiply);
    }
    desaturate(): void {
        this.saturate(-1);
    }
    night(intensity?: number, multiply?: boolean): void {
        const i = intensity || 0.1;
        this.load(colors(i * -2, -i, 0, 0, 0, -i, 0, i, 0, 0, 0, i, i * 2, 0, 0), multiply);
    }
    predator(amount: number, multiply?: boolean): void {
        // biome-ignore format: a row of the matrix on each line.
        const rows = [
            11.224130630493164, -4.794486999511719, -2.8746118545532227, 0, 0.40342438220977783,
            -3.6330697536468506, 9.193157196044922, -2.951810836791992, 0, -1.316135048866272,
            -3.2184197902679443, -4.2375030517578125, 7.476448059082031, 0, 0.8044459223747253,
        ];
        this.load(colors(...rows.map((value) => value * amount)), multiply);
    }
    colorTone(
        desaturation?: number,
        toned?: number,
        lightColor?: ColorSource,
        darkColor?: ColorSource,
        multiply?: boolean,
    ): void {
        const light = new Color(lightColor || 0xffe580);
        const dark = new Color(darkColor || 0x338000);
        const [lr, lg, lb] = [light.red, light.green, light.blue];
        const [dr, dg, db] = [dark.red, dark.green, dark.blue];
        // biome-ignore format: a row of the matrix on each line.
        this.load([
            0.3, 0.59, 0.11, 0, 0,
            lr, lg, lb, desaturation || 0.2, 0,
            dr, dg, db, toned || 0.15, 0,
            lr - dr, lg - dg, lb - db, 0, 0,
        ], multiply);
    }

    blackAndWhite(multiply?: boolean): void {
        this.load(LOOKS.blackAndWhite, multiply);
    }
    negative(multiply?: boolean): void {
        this.load(LOOKS.negative, multiply);
    }
    sepia(multiply?: boolean): void {
        this.load(LOOKS.sepia, multiply);
    }
    technicolor(multiply?: boolean): void {
        this.load(LOOKS.technicolor, multiply);
    }
    polaroid(multiply?: boolean): void {
        this.load(LOOKS.polaroid, multiply);
    }
    toBGR(multiply?: boolean): void {
        this.load(LOOKS.toBGR, multiply);
    }
    kodachrome(multiply?: boolean): void {
        this.load(LOOKS.kodachrome, multiply);
    }
    browni(multiply?: boolean): void {
        this.load(LOOKS.browni, multiply);
    }
    vintage(multiply?: boolean): void {
        this.load(LOOKS.vintage, multiply);
    }
    lsd(multiply?: boolean): void {
        this.load(LOOKS.lsd, multiply);
    }
}
