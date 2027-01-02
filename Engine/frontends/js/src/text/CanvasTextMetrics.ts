import type { TextStyle } from './TextStyle.js';
import { wordWrap } from './wordWrap.js';

export interface FontMetrics {
    ascent: number;
    descent: number;
    fontSize: number;
}

let context: OffscreenCanvasRenderingContext2D | null = null;
const segmenter = new Intl.Segmenter();
const fonts = new Map<string, FontMetrics>();
const measured = new Map<string, CanvasTextMetrics>();
const CACHE_SIZE = 1000;

/** The size of a text and of each of its lines. */
export class CanvasTextMetrics {
    private constructor(
        readonly text: string,
        readonly style: TextStyle,
        readonly width: number,
        readonly height: number,
        readonly lines: string[],
        readonly lineWidths: number[],
        readonly lineHeight: number,
        readonly maxLineWidth: number,
        readonly fontProperties: FontMetrics,
    ) {}

    /** Tall enough for every letter a line may hold: its box is the line's. */
    static METRICS_STRING = '|ÉqÅ';
    static BASELINE_SYMBOL = 'M';

    static get context(): OffscreenCanvasRenderingContext2D {
        context ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
        return context;
    }

    /** What a reader takes for one character, an emoji of several code points too. */
    static graphemeSegmenter = (text: string): string[] => Array.from(segmenter.segment(text), (s) => s.segment);

    static measureFont(font: string): FontMetrics {
        const known = fonts.get(font);
        if (known) return known;
        const ctx = CanvasTextMetrics.context;
        ctx.font = font;
        const box = ctx.measureText(CanvasTextMetrics.METRICS_STRING + CanvasTextMetrics.BASELINE_SYMBOL);
        const ascent = box.actualBoundingBoxAscent;
        const descent = box.actualBoundingBoxDescent;
        const metrics = { ascent, descent, fontSize: ascent + descent };
        fonts.set(font, metrics);
        return metrics;
    }

    /** Call when a font has finished loading: its name measured differently before. */
    static clearMetrics(font?: string): void {
        if (font) fonts.delete(font);
        else fonts.clear();
        measured.clear();
    }

    /** How far the next text would start. `context` already has the font. */
    static measureAdvance(text: string, letterSpacing: number): number {
        const width = CanvasTextMetrics.context.measureText(text).width;
        return width > 0 ? width + (CanvasTextMetrics.graphemeSegmenter(text).length - 1) * letterSpacing : width;
    }

    private static measureLine(text: string, letterSpacing: number): number {
        const box = CanvasTextMetrics.context.measureText(text);
        const spacing =
            box.width > 0 ? (CanvasTextMetrics.graphemeSegmenter(text).length - 1) * letterSpacing : 0;
        return Math.max(box.width, box.actualBoundingBoxRight + box.actualBoundingBoxLeft) + spacing;
    }

    static measureText(
        text = ' ',
        style: TextStyle,
        _canvas?: unknown,
        wrap: boolean = style.wordWrap,
    ): CanvasTextMetrics {
        const key = `${text}-${style.styleKey}-${wrap}`;
        const known = measured.get(key);
        if (known) return known;

        const font = style.fontString;
        let metrics = CanvasTextMetrics.measureFont(font);
        if (metrics.fontSize === 0) {
            const size = Number(style.fontSize);
            metrics = { ascent: size, descent: 0, fontSize: size };
        }
        CanvasTextMetrics.context.font = font;
        const lines = (wrap ? wordWrap(text, style) : text).split(/\r\n|\r|\n/);
        const lineWidths = lines.map((line) => CanvasTextMetrics.measureLine(line, style.letterSpacing));
        const maxLineWidth = Math.max(0, ...lineWidths);
        const stroke = style._stroke?.width ?? 0;
        const shadow = style.dropShadow?.distance ?? 0;
        const lineHeight = style.lineHeight || metrics.fontSize;
        const advance = lineHeight + style.leading;
        const result = new CanvasTextMetrics(
            text,
            style,
            maxLineWidth + stroke + shadow,
            Math.max(lineHeight, metrics.fontSize + stroke) + (lines.length - 1) * advance + shadow,
            lines,
            lineWidths,
            advance,
            maxLineWidth,
            metrics,
        );
        if (measured.size >= CACHE_SIZE) measured.delete(measured.keys().next().value!);
        measured.set(key, result);
        return result;
    }
}
