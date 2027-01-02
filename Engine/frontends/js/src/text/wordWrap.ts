import { CanvasTextMetrics } from './CanvasTextMetrics.js';
import type { TextStyle } from './TextStyle.js';

// Tab, space, the spaces of U+2000 that may end a line, and the one of Chinese and Japanese.
const isSpace = (char: string | undefined): boolean =>
    char !== undefined && /^[\t \u2000-\u2006\u2008-\u200a\u205f\u3000]/.test(char);
const isNewline = (char: string): boolean => /^[\n\r]/.test(char);
// A line may end after these although no space follows: -, hyphens, dashes, the soft hyphen.
const BREAK_AFTER = /[-\u2010\u2013\u2014\u00ad]/;

/** Words, each with the dash that ends it, and everything between them one by one. */
export function tokenize(text: string): string[] {
    const tokens: string[] = [];
    let word = '';
    const flush = (): void => {
        if (word) tokens.push(word);
        word = '';
    };
    for (let i = 0; i < text.length; i++) {
        const char = text[i]!;
        const next = text[i + 1];
        if (isSpace(char) || isNewline(char)) {
            flush();
            if (char === '\r' && next === '\n') {
                tokens.push('\r\n');
                i++;
            } else {
                tokens.push(char);
            }
            continue;
        }
        word += char;
        if (BREAK_AFTER.test(char) && next && !isSpace(next) && !isNewline(next)) flush();
    }
    flush();
    return tokens;
}

function trimEnd(line: string): string {
    let end = line.length;
    while (end > 0 && isSpace(line[end - 1])) end--;
    return line.slice(0, end);
}

/** The text with a line break wherever it would run past `wordWrapWidth`. */
export function wordWrap(text: string, style: TextStyle): string {
    const { letterSpacing, whiteSpace, breakWords } = style;
    const collapseSpaces = whiteSpace !== 'pre';
    const collapseNewlines = whiteSpace === 'normal';
    const limit = style.wordWrapWidth + letterSpacing;
    const widths = new Map<string, number>();
    const measure = (part: string): number => {
        let width = widths.get(part);
        if (width === undefined) {
            width = CanvasTextMetrics.measureAdvance(part, letterSpacing) + letterSpacing;
            widths.set(part, width);
        }
        return width;
    };

    const lines: string[] = [];
    let line = '';
    let width = 0;
    // Spaces at the start of a paragraph stay, those after a wrapped line go.
    let keepSpaces = !collapseSpaces;
    const endLine = (): void => {
        lines.push(trimEnd(line));
        line = '';
        width = 0;
    };

    for (let token of tokenize(text)) {
        if (isNewline(token)) {
            if (!collapseNewlines) {
                endLine();
                keepSpaces = !collapseSpaces;
                continue;
            }
            token = ' ';
        }
        if (collapseSpaces && isSpace(token) && isSpace(line[line.length - 1])) continue;

        const tokenWidth = measure(token);
        if (tokenWidth > limit) {
            if (line) endLine();
            if (breakWords) {
                for (const char of CanvasTextMetrics.graphemeSegmenter(token)) {
                    const charWidth = measure(char);
                    if (charWidth + width > limit) {
                        endLine();
                        keepSpaces = false;
                    }
                    line += char;
                    width += charWidth;
                }
            } else {
                line = token;
                endLine();
                keepSpaces = false;
            }
            continue;
        }
        if (tokenWidth + width > limit) {
            endLine();
            keepSpaces = false;
        }
        if (line || !isSpace(token) || keepSpaces) {
            line += token;
            width += tokenWidth;
        }
    }
    const last = trimEnd(line);
    if (last) lines.push(last);
    return lines.join('\n');
}
