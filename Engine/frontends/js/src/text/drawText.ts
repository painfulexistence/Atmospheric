import { Color } from '../Color.js';
import { type ConvertedFillStyle, FillGradient } from '../graphics/FillStyle.js';
import { Matrix } from '../maths/Matrix.js';
import { Rectangle } from '../maths/shapes.js';
import { Texture } from '../textures/Texture.js';
import { CanvasTextMetrics } from './CanvasTextMetrics.js';
import type { TextStyle } from './TextStyle.js';

type Context = OffscreenCanvasRenderingContext2D;

/** The paint for a fill style. A gradient in local space runs over the whole text, or over each line of it. */
function paintOf(style: ConvertedFillStyle, context: Context, metrics: CanvasTextMetrics, padding: number) {
    const { fill, texture } = style;
    if (!fill && texture === Texture.WHITE) return new Color(style.color).setAlpha(style.alpha).toHexa();
    if (!(fill instanceof FillGradient)) {
        const pattern = context.createPattern(texture.source.resource as CanvasImageSource, 'repeat')!;
        const { a, b, c, d, tx, ty } = style.matrix ?? new Matrix();
        pattern.setTransform({ a, b, c, d, e: tx, f: ty });
        return pattern;
    }

    const local = fill.textureSpace === 'local';
    const width = local ? metrics.width + padding : 1;
    const height = local ? metrics.height + padding : 1;
    const stops = fill.colorStops.map(({ offset, color }) => ({ offset, color: new Color(color).toHex() }));
    if (fill.type === 'radial') {
        const { center = { x: 0.5, y: 0.5 }, innerRadius = 0, outerRadius = 0.5 } = fill.options;
        const outer = fill.options.outerCenter ?? center;
        const gradient = context.createRadialGradient(
            center.x * width,
            center.y * height,
            innerRadius * width,
            outer.x * width,
            outer.y * height,
            outerRadius * width,
        );
        for (const { offset, color } of stops) gradient.addColorStop(offset, color);
        return gradient;
    }
    const { start = { x: 0, y: 0 }, end = { x: 0, y: 1 } } = fill.options;
    const gradient = context.createLinearGradient(start.x * width, start.y * height, end.x * width, end.y * height);
    const vertical = Math.abs(end.x - start.x) < Math.abs((end.y - start.y) * 0.1);
    if (!vertical || !local) {
        for (const { offset, color } of stops) gradient.addColorStop(offset, color);
        return gradient;
    }
    for (let line = 0; line < metrics.lines.length; line++) {
        const top = (line * metrics.lineHeight + padding / 2) / height;
        for (const { offset, color } of stops) {
            const at = Math.max(0, Math.min(1, top + offset * (metrics.lineHeight / height)));
            gradient.addColorStop(Math.floor(at * 1e5) / 1e5, color);
        }
    }
    return gradient;
}

function drawLine(
    context: Context,
    text: string,
    x: number,
    y: number,
    letterSpacing: number,
    wordSpacing: number,
    stroke: boolean,
): void {
    const draw = (part: string, at: number): void => {
        if (stroke) context.strokeText(part, at, y);
        else context.fillText(part, at, y);
    };
    if (!letterSpacing && !wordSpacing) {
        draw(text, x);
        return;
    }
    if (!letterSpacing) {
        const space = context.measureText(' ').width;
        let at = x;
        for (const word of text.split(' ')) {
            draw(word, at);
            at += context.measureText(word).width + space + wordSpacing;
        }
        return;
    }
    // Measured with what follows, so that kerning is kept between the letters.
    const characters = CanvasTextMetrics.graphemeSegmenter(text);
    let at = x;
    let rest = context.measureText(text).width;
    characters.forEach((char, i) => {
        draw(char, at);
        const after = context.measureText(characters.slice(i + 1).join('')).width;
        at += rest - after + letterSpacing + (char === ' ' ? wordSpacing : 0);
        rest = after;
    });
}

/** Draws `text` and returns the part of the canvas that holds it, in pixels. */
export function drawText(
    text: string,
    style: TextStyle,
    resolution: number,
    create: (width: number, height: number) => Context,
): Rectangle {
    const { padding, dropShadow: shadow, _stroke: stroke, align } = style;
    const metrics = CanvasTextMetrics.measureText(text || ' ', style);
    const { lines, lineWidths, lineHeight, maxLineWidth, fontProperties } = metrics;
    const width = Math.ceil(Math.ceil(Math.max(1, metrics.width) + padding * 2) * resolution);
    const height = Math.ceil(Math.ceil(Math.max(1, metrics.height) + padding * 2) * resolution);

    const context = create(width, height);
    context.scale(resolution, resolution);
    context.textBaseline = style.textBaseline;
    context.font = style.fontString;
    const halfStroke = (stroke?.width ?? 0) / 2;
    if (stroke?.width) {
        context.lineWidth = stroke.width;
        context.miterLimit = stroke.miterLimit;
        context.lineJoin = stroke.join;
        context.lineCap = stroke.cap;
    }
    const shift = Math.max(0, (lineHeight - fontProperties.fontSize) / 2);

    const pass = (offset: number): void => {
        lines.forEach((line, i) => {
            const spare = maxLineWidth - lineWidths[i]!;
            const indent = align === 'right' ? spare : align === 'center' ? spare / 2 : 0;
            const spaces = line.split(' ').length - 1;
            const justify = align === 'justify' && style.wordWrap && i < lines.length - 1 && spaces > 0;
            const x = halfStroke + indent + padding;
            const y = halfStroke + i * lineHeight + fontProperties.ascent + shift + padding - offset;
            const wordSpacing = justify ? spare / spaces : 0;
            if (stroke?.width) drawLine(context, line, x, y, style.letterSpacing, wordSpacing, true);
            drawLine(context, line, x, y, style.letterSpacing, wordSpacing, false);
        });
    };

    if (shadow) {
        // The text itself is drawn above the canvas, out of sight; only its shadow falls inside.
        const away = Math.ceil(Math.max(1, height, height / resolution) + padding * 2);
        context.fillStyle = context.strokeStyle = 'black';
        context.shadowColor = new Color(shadow.color).setAlpha(shadow.alpha).toRgbaString();
        context.shadowBlur = shadow.blur * resolution;
        context.shadowOffsetX = Math.cos(shadow.angle) * shadow.distance * resolution;
        context.shadowOffsetY = Math.sin(shadow.angle) * shadow.distance * resolution + away * resolution;
        pass(away);
        context.shadowColor = 'rgba(0,0,0,0)';
    }
    context.fillStyle = paintOf(style._fill, context, metrics, padding * 2);
    if (stroke?.width) context.strokeStyle = paintOf(stroke, context, metrics, halfStroke + padding * 2);
    pass(0);

    return style.trim ? trimmed(context, width, height) : new Rectangle(0, 0, width, height);
}

/** The box around every pixel that is not empty. */
function trimmed(context: Context, width: number, height: number): Rectangle {
    const { data } = context.getImageData(0, 0, width, height);
    let left = width;
    let top = height;
    let right = 0;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (!data[(y * width + x) * 4 + 3]) continue;
            left = Math.min(left, x);
            right = Math.max(right, x + 1);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y + 1);
        }
    }
    return right > left ? new Rectangle(left, top, right - left, bottom - top) : new Rectangle();
}
