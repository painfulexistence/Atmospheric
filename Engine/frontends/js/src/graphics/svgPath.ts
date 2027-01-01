import type { GraphicsPath } from './GraphicsPath.js';

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const NUMBER = /^[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i;
// The two flags of an arc may be written without anything between them: "a1 1 0 01 5 5".
const FLAG = /^[\s,]*([01])/;

/** Draws the `d` of an SVG path. */
export function parseSVGPath(d: string, path: GraphicsPath): void {
    let rest = d;
    let command = '';
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    // The handle the next S or T mirrors.
    let handleX = 0;
    let handleY = 0;
    let previous = '';

    for (;;) {
        const letter = /^[\s,]*([a-z])/i.exec(rest);
        if (letter) {
            command = letter[1]!;
            rest = rest.slice(letter[0].length);
        } else if (!rest.trim()) {
            return;
        } else if (command.toUpperCase() === 'M') {
            // More points after a move are lines.
            command = command === 'M' ? 'L' : 'l';
        }
        const type = command.toUpperCase();
        const count = ARGUMENTS[type];
        if (count === undefined) throw new Error(`Unknown SVG path command: ${command}`);
        const values: number[] = [];
        for (let i = 0; i < count; i++) {
            const match = (type === 'A' && (i === 3 || i === 4) ? FLAG : NUMBER).exec(rest);
            if (!match) throw new Error(`SVG path: ${command} needs ${count} numbers`);
            values.push(Number(match[1]));
            rest = rest.slice(match[0].length);
        }
        if (count === 0 && !letter) throw new Error('SVG path: numbers after Z');

        const dx = command === type ? 0 : x;
        const dy = command === type ? 0 : y;
        const [a = 0, b = 0, c = 0, e = 0, f = 0, g = 0, h = 0] = values;
        switch (type) {
            case 'M':
                x = a + dx;
                y = b + dy;
                startX = x;
                startY = y;
                path.moveTo(x, y);
                break;
            case 'L':
                x = a + dx;
                y = b + dy;
                path.lineTo(x, y);
                break;
            case 'H':
                x = a + dx;
                path.lineTo(x, y);
                break;
            case 'V':
                y = a + dy;
                path.lineTo(x, y);
                break;
            case 'C':
                path.bezierCurveTo(a + dx, b + dy, c + dx, e + dy, f + dx, g + dy);
                handleX = c + dx;
                handleY = e + dy;
                x = f + dx;
                y = g + dy;
                break;
            case 'S': {
                const mirrored = 'CS'.includes(previous) && previous !== '';
                const cpx = mirrored ? 2 * x - handleX : x;
                const cpy = mirrored ? 2 * y - handleY : y;
                path.bezierCurveTo(cpx, cpy, a + dx, b + dy, c + dx, e + dy);
                handleX = a + dx;
                handleY = b + dy;
                x = c + dx;
                y = e + dy;
                break;
            }
            case 'Q':
                path.quadraticCurveTo(a + dx, b + dy, c + dx, e + dy);
                handleX = a + dx;
                handleY = b + dy;
                x = c + dx;
                y = e + dy;
                break;
            case 'T': {
                const mirrored = 'QT'.includes(previous) && previous !== '';
                handleX = mirrored ? 2 * x - handleX : x;
                handleY = mirrored ? 2 * y - handleY : y;
                x = a + dx;
                y = b + dy;
                path.quadraticCurveTo(handleX, handleY, x, y);
                break;
            }
            case 'A':
                x = g + dx;
                y = h + dy;
                path.arcToSvg(a, b, c, e, f, x, y);
                break;
            case 'Z':
                path.closePath();
                x = startX;
                y = startY;
                // What follows without a move goes on from where the shape began.
                path.moveTo(x, y);
                break;
        }
        previous = type;
    }
}
