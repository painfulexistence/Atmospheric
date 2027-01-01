export interface RgbColor {
    r: number;
    g: number;
    b: number;
}
/** What a colour may be written as: 0xff8800, '#f80', 'orange', 'rgba(…)', [1, 0.5, 0], { r, g, b }. */
export type ColorSource =
    | string
    | number
    | number[]
    | Float32Array
    | Uint8Array
    | Uint8ClampedArray
    | (RgbColor & { a?: number })
    | Color
    | Number;

const named = new Map<string, [number, number, number, number]>();
let context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

/** Names, hsl() and whatever else CSS knows: the browser draws one pixel of it. */
function parseWithCanvas(value: string): [number, number, number, number] {
    const known = named.get(value);
    if (known) return known;
    context ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
    // An invalid colour leaves fillStyle as it was; two different starts tell.
    context.fillStyle = '#000';
    context.fillStyle = value;
    const first = context.fillStyle;
    context.fillStyle = '#fff';
    context.fillStyle = value;
    if (context.fillStyle !== first) throw new Error(`Unable to convert color ${value}`);
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    const parsed: [number, number, number, number] = [r! / 255, g! / 255, b! / 255, a! / 255];
    named.set(value, parsed);
    return parsed;
}

function parseString(value: string): [number, number, number, number] {
    const text = value.trim().toLowerCase();
    const hex = /^(?:#|0x)?([0-9a-f]{3,8})$/.exec(text)?.[1];
    if (hex && hex.length !== 5 && hex.length !== 7) {
        const digits = hex.length <= 4 ? [...hex].map((d) => d + d) : (hex.match(/../g) ?? []);
        const [r, g, b, a = 1] = digits.map((d) => Number.parseInt(d, 16) / 255);
        return [r!, g!, b!, a];
    }
    const rgb = /^rgba?\(([^)]+)\)$/.exec(text)?.[1];
    if (rgb) {
        const parts = rgb.split(/[\s,/]+/).filter(Boolean);
        const read = (part: string, scale: number): number =>
            part.endsWith('%') ? Number.parseFloat(part) / 100 : Number.parseFloat(part) / scale;
        const [r, g, b] = parts.map((part) => read(part, 255));
        const a = parts[3] === undefined ? 1 : read(parts[3], 1);
        return [r!, g!, b!, a];
    }
    return parseWithCanvas(text);
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
// PixiJS cuts off the fraction; the little extra keeps 51 / 255 at 51.
const byte = (n: number): number => Math.floor(n * 255 + 1e-3);

export class Color {
    private rgba: [number, number, number, number] = [1, 1, 1, 1];
    private source: Exclude<ColorSource, Color> | null = 0xffffff;

    static readonly shared = new Color();

    constructor(value: ColorSource = 0xffffff) {
        this.setValue(value);
    }

    static isColorLike(value: unknown): value is ColorSource {
        return (
            typeof value === 'number' ||
            typeof value === 'string' ||
            value instanceof Number ||
            value instanceof Color ||
            Array.isArray(value) ||
            value instanceof Uint8Array ||
            value instanceof Uint8ClampedArray ||
            value instanceof Float32Array ||
            (typeof value === 'object' && value !== null && 'r' in value && 'g' in value && 'b' in value)
        );
    }

    get red(): number {
        return this.rgba[0];
    }
    get green(): number {
        return this.rgba[1];
    }
    get blue(): number {
        return this.rgba[2];
    }
    get alpha(): number {
        return this.rgba[3];
    }

    get value(): Exclude<ColorSource, Color> | null {
        return this.source;
    }
    set value(value: ColorSource) {
        this.setValue(value);
    }

    setValue(value: ColorSource): this {
        if (value instanceof Color) {
            this.rgba = [...value.rgba];
            this.source = value.source;
            return this;
        }
        if (typeof value === 'number' || value instanceof Number) {
            const n = Number(value);
            if (!(n >= 0 && n <= 0xffffff)) throw new Error(`Unable to convert color ${n}`);
            this.rgba = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
        } else if (typeof value === 'string') {
            this.rgba = [...parseString(value)];
        } else if (Array.isArray(value) || value instanceof Float32Array) {
            this.rgba = [clamp01(value[0]!), clamp01(value[1]!), clamp01(value[2]!), clamp01(value[3] ?? 1)];
        } else if (value instanceof Uint8Array || value instanceof Uint8ClampedArray) {
            this.rgba = [value[0]! / 255, value[1]! / 255, value[2]! / 255, (value[3] ?? 255) / 255];
        } else {
            const { r, g, b, a = 1 } = value as RgbColor & { a?: number };
            this.rgba = [r / 255, g / 255, b / 255, a];
        }
        this.source = value;
        return this;
    }

    setAlpha(alpha: number): this {
        this.rgba[3] = clamp01(alpha);
        this.source = null;
        return this;
    }

    multiply(value: ColorSource): this {
        const other = new Color(value);
        this.rgba = this.rgba.map((n, i) => n * other.rgba[i]!) as typeof this.rgba;
        this.source = null;
        return this;
    }

    premultiply(alpha: number, applyToRgb = true): this {
        if (applyToRgb) for (let i = 0; i < 3; i++) this.rgba[i]! *= alpha;
        this.rgba[3] = alpha;
        this.source = null;
        return this;
    }

    toNumber(): number {
        return (byte(this.red) << 16) + (byte(this.green) << 8) + byte(this.blue);
    }

    toBgrNumber(): number {
        return (byte(this.blue) << 16) + (byte(this.green) << 8) + byte(this.red);
    }

    toHex(): string {
        return `#${this.toNumber().toString(16).padStart(6, '0')}`;
    }

    toHexa(): string {
        return this.toHex() + byte(this.alpha).toString(16).padStart(2, '0');
    }

    toRgb(): RgbColor {
        return { r: byte(this.red), g: byte(this.green), b: byte(this.blue) };
    }

    toRgba(): RgbColor & { a: number } {
        return { ...this.toRgb(), a: this.alpha };
    }

    toRgbaString(): string {
        const { r, g, b } = this.toRgb();
        return `rgba(${r},${g},${b},${this.alpha})`;
    }

    toArray(): number[] {
        return [...this.rgba];
    }

    toRgbArray(): number[] {
        return this.rgba.slice(0, 3);
    }

    toUint8RgbArray(): number[] {
        return this.toRgbArray().map(byte);
    }
}

/** 0xRRGGBB and 0xBBGGRR into each other. */
export function swapRedBlue(color: number): number {
    return ((color & 0xff) << 16) | (color & 0xff00) | ((color >> 16) & 0xff);
}

/** Two tints one over the other, channel by channel; any byte order, if it is the same one. */
export function multiplyColors(a: number, b: number): number {
    if (a === 0xffffff) return b;
    if (b === 0xffffff) return a;
    const r = (((a >> 16) & 255) * ((b >> 16) & 255) + 127) / 255;
    const g = (((a >> 8) & 255) * ((b >> 8) & 255) + 127) / 255;
    const blue = ((a & 255) * (b & 255) + 127) / 255;
    return ((r | 0) << 16) | ((g | 0) << 8) | (blue | 0);
}
