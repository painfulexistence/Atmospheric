import { EventEmitter } from 'eventemitter3';
import { Color, type ColorSource } from '../Color.js';
import {
    type ConvertedFillStyle,
    type ConvertedStrokeStyle,
    type FillInput,
    type FillStyle,
    type StrokeInput,
    type StrokeStyle,
    FillGradient,
    FillPattern,
    toFillStyle,
    toStrokeStyle,
} from '../graphics/FillStyle.js';
import { uid, warnOnce } from '../utils.js';

export interface TextDropShadow {
    alpha: number;
    angle: number;
    blur: number;
    color: ColorSource;
    distance: number;
}

interface Values {
    align: 'left' | 'center' | 'right' | 'justify';
    /** Break inside a word that is longer than a line. */
    breakWords: boolean;
    fontFamily: string | string[];
    fontSize: number | string;
    fontStyle: 'normal' | 'italic' | 'oblique';
    fontVariant: 'normal' | 'small-caps';
    fontWeight: string;
    leading: number;
    letterSpacing: number;
    lineHeight: number;
    /** Room around the text, for fonts that draw outside their box. */
    padding: number;
    textBaseline: CanvasTextBaseline;
    trim: boolean;
    whiteSpace: 'normal' | 'pre' | 'pre-line';
    wordWrap: boolean;
    wordWrapWidth: number;
}

export interface TextStyleOptions extends Partial<Values> {
    fill?: FillInput;
    stroke?: StrokeInput | null;
    dropShadow?: boolean | Partial<TextDropShadow> | null;
    tagStyles?: Record<string, TextStyleOptions>;
    filters?: unknown;
}

const defaults: Values = {
    align: 'left',
    breakWords: false,
    fontFamily: 'Arial',
    fontSize: 26,
    fontStyle: 'normal',
    fontVariant: 'normal',
    fontWeight: 'normal',
    leading: 0,
    letterSpacing: 0,
    lineHeight: 0,
    padding: 0,
    textBaseline: 'alphabetic',
    trim: false,
    whiteSpace: 'pre',
    wordWrap: false,
    wordWrapWidth: 100,
};

const genericFamilies = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: the accessors are defined below, one for each of Values.
export interface TextStyle extends Values {}

/** How a Text looks. Changing it redraws every Text that uses it. */
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: see above.
export class TextStyle extends EventEmitter<{ update: [TextStyle] }> {
    static defaultDropShadow: TextDropShadow = {
        alpha: 1,
        angle: Math.PI / 6,
        blur: 0,
        color: 'black',
        distance: 5,
    };
    static defaultTextStyle: TextStyleOptions = { ...defaults, fill: 'black', stroke: null, dropShadow: null };

    readonly uid = uid();
    private tick = 0;
    /** @internal */
    values: Values = { ...defaults };
    private fillInput: FillInput = 'black';
    private strokeInput: StrokeInput | null = null;
    private shadow: TextDropShadow | null = null;
    /** What to paint with. */
    _fill: ConvertedFillStyle = toFillStyle('black');
    _stroke: ConvertedStrokeStyle | null = null;

    constructor(style: TextStyleOptions | TextStyle = {}) {
        super();
        this.assign({ ...TextStyle.defaultTextStyle, ...(style instanceof TextStyle ? style.toObject() : style) });
    }

    /** A new one after every change. */
    get styleKey(): string {
        return `${this.uid}-${this.tick}`;
    }

    update(): void {
        this.tick++;
        this.emit('update', this);
    }

    assign(style: TextStyleOptions): this {
        if (style.tagStyles) warnOnce('Text styles for tags are not supported; tags are drawn as written.');
        for (const [key, value] of Object.entries(style)) {
            if (value !== undefined) (this as Record<string, unknown>)[key] = value;
        }
        return this;
    }

    reset(): void {
        this.assign(TextStyle.defaultTextStyle);
    }

    /** An object whose changes are noticed: `style.stroke.width = 4`. */
    private watch<T extends object>(value: T, changed: (value: T) => void): T {
        return new Proxy(value, {
            set: (target, key, next) => {
                (target as Record<PropertyKey, unknown>)[key] = next;
                changed(target);
                this.update();
                return true;
            },
        });
    }

    get fill(): FillInput {
        return this.fillInput;
    }
    set fill(value: FillInput) {
        if (value === this.fillInput) return;
        this._fill = toFillStyle(value);
        this.fillInput = isStyleObject(value) ? this.watch({ ...value }, (v) => (this._fill = toFillStyle(v))) : value;
        this.update();
    }

    get stroke(): StrokeInput | null {
        return this.strokeInput;
    }
    set stroke(value: StrokeInput | null) {
        if (value === this.strokeInput) return;
        this._stroke = value === null ? null : toStrokeStyle(value);
        this.strokeInput = isStyleObject(value)
            ? this.watch({ ...value }, (v) => (this._stroke = toStrokeStyle(v)))
            : value;
        this.update();
    }

    get dropShadow(): TextDropShadow | null {
        return this.shadow;
    }
    set dropShadow(value: boolean | Partial<TextDropShadow> | null) {
        if (!value && !this.shadow) return;
        const options = typeof value === 'object' ? value : {};
        this.shadow = value ? this.watch({ ...TextStyle.defaultDropShadow, ...options }, () => {}) : null;
        this.update();
    }

    /** What a canvas wants as its font. */
    get fontString(): string {
        const { fontStyle, fontVariant, fontWeight, fontSize, fontFamily } = this.values;
        const families = (Array.isArray(fontFamily) ? fontFamily : fontFamily.split(',')).map((name) => {
            const family = name.trim();
            return /(["'])[^'"]+\1/.test(family) || genericFamilies.has(family) ? family : `"${family}"`;
        });
        return `${fontStyle} ${fontVariant} ${fontWeight} ${fontSize}px ${families.join(',')}`;
    }

    toObject(): TextStyleOptions {
        return {
            ...this.values,
            fill: isStyleObject(this.fillInput) ? { ...this.fillInput } : this.fillInput,
            stroke: isStyleObject(this.strokeInput) ? { ...this.strokeInput } : this.strokeInput,
            dropShadow: this.shadow && { ...this.shadow },
        };
    }

    clone(): TextStyle {
        return new TextStyle(this);
    }

    destroy(_options?: unknown): void {
        this.removeAllListeners();
    }
}

function isStyleObject(value: unknown): value is FillStyle & StrokeStyle {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Color.isColorLike(value) &&
        !(value instanceof FillGradient) &&
        !(value instanceof FillPattern)
    );
}

for (const key of Object.keys(defaults) as (keyof Values)[]) {
    Object.defineProperty(TextStyle.prototype, key, {
        get(this: TextStyle) {
            return this.values[key];
        },
        set(this: TextStyle, value: never) {
            const next = key === 'fontSize' && typeof value === 'string' ? (Number.parseInt(value, 10) as never) : value;
            if (this.values[key] === next) return;
            this.values[key] = next;
            this.update();
        },
    });
}
