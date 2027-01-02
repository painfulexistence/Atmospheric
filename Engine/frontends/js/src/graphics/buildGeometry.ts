import earcut from 'earcut';
import { Matrix } from '../maths/Matrix.js';
import { Polygon } from '../maths/shapes.js';
import type { StageGeometry } from '../renderer/StageGeometry.js';
import { Texture } from '../textures/Texture.js';
import type { TextureSource } from '../textures/TextureSource.js';
import { type ConvertedFillStyle, type ConvertedStrokeStyle, FillGradient } from './FillStyle.js';
import type { GraphicsInstruction } from './GraphicsContext.js';
import type { PathShape } from './GraphicsPath.js';
import { buildLine } from './tessellate.js';

/** Triangles that share a texture, a colour and an opacity. */
export interface GeometryBatch {
    firstIndex: number;
    indexCount: number;
    source: TextureSource | null;
    color: number;
    alpha: number;
}

function outlineOf({ shape, transform }: PathShape): number[] {
    const points = shape.outline();
    if (transform) transformPoints(points, transform);
    return points;
}

function transformPoints(points: number[], { a, b, c, d, tx, ty }: Matrix): void {
    for (let i = 0; i < points.length; i += 2) {
        const x = points[i]!;
        const y = points[i + 1]!;
        points[i] = a * x + c * y + tx;
        points[i + 1] = b * x + d * y + ty;
    }
}

/** The filled triangles of a shape: its corners and three indices per triangle. */
function triangulate(entry: PathShape): { points: number[]; indices: number[] } {
    const points = outlineOf(entry);
    if (points.length < 6) return { points: [], indices: [] };
    if (!(entry.shape instanceof Polygon) && !entry.holes?.length) {
        const indices: number[] = [];
        for (let i = 2; i < points.length / 2; i++) indices.push(0, i - 1, i);
        return { points, indices };
    }
    const starts: number[] = [];
    for (const hole of entry.holes ?? []) {
        const outline = outlineOf(hole);
        if (outline.length < 6) continue;
        starts.push(points.length / 2);
        for (const value of outline) points.push(value);
    }
    return { points, indices: earcut(points, starts.length ? starts : undefined, 2) };
}

function isConvex(points: number[]): boolean {
    const count = points.length / 2;
    let sign = 0;
    let turned = 0;
    for (let i = 0; i < count; i++) {
        const j = ((i + 1) % count) * 2;
        const k = ((i + 2) % count) * 2;
        const ax = points[j]! - points[i * 2]!;
        const ay = points[j + 1]! - points[i * 2 + 1]!;
        const bx = points[k]! - points[j]!;
        const by = points[k + 1]! - points[j + 1]!;
        const cross = ax * by - ay * bx;
        turned += Math.atan2(cross, ax * bx + ay * by);
        if (Math.abs(cross) < 1e-9) continue;
        if (sign && Math.sign(cross) !== sign) return false;
        sign = Math.sign(cross);
    }
    // A star drawn in one stroke turns the same way at each corner, but twice around.
    return sign !== 0 && Math.abs(turned) < Math.PI * 2 + 0.01;
}

/** The filled shapes as convex polygons, for a mask. */
export function maskPiecesOf(instructions: readonly GraphicsInstruction[]): number[][] {
    const pieces: number[][] = [];
    for (const instruction of instructions) {
        if (instruction.action === 'texture') {
            const { dx, dy, dw, dh, transform } = instruction;
            const points = [dx, dy, dx + dw, dy, dx + dw, dy + dh, dx, dy + dh];
            transformPoints(points, transform);
            pieces.push(points);
            continue;
        }
        for (const entry of shapesOf(instruction)) {
            if (instruction.action === 'stroke') {
                const vertices: number[] = [];
                const indices: number[] = [];
                addStroke(entry, instruction.style, 1, vertices, indices);
                addTriangles(pieces, vertices, indices);
                continue;
            }
            const outline = outlineOf(entry);
            if (!entry.holes?.length && outline.length >= 6 && isConvex(outline)) {
                pieces.push(outline);
            } else {
                const { points, indices } = triangulate(entry);
                addTriangles(pieces, points, indices);
            }
        }
    }
    return pieces;
}

function addTriangles(out: number[][], points: number[], indices: number[]): void {
    for (let i = 0; i < indices.length; i += 3) {
        const piece: number[] = [];
        for (let k = 0; k < 3; k++) piece.push(points[indices[i + k]! * 2]!, points[indices[i + k]! * 2 + 1]!);
        out.push(piece);
    }
}

/** The shapes of a fill or a stroke. What was cut out is a hole in the last of them. */
export function shapesOf(instruction: Exclude<GraphicsInstruction, { action: 'texture' }>): PathShape[] {
    const shapes = instruction.path.shapes;
    const hole = instruction.hole?.shapes;
    if (!hole?.length) return shapes;
    if (instruction.action === 'stroke') return [...hole, ...shapes];
    const last = shapes[shapes.length - 1];
    return last ? [...shapes.slice(0, -1), { ...last, holes: hole }] : shapes;
}

function addStroke(
    entry: PathShape,
    style: ConvertedStrokeStyle,
    pixel: number,
    vertices: number[],
    indices: number[],
): void {
    const points = outlineOf(entry);
    if (points.length < 4) return;
    const line = style.pixelLine ? { ...style, width: pixel, alignment: 0.5 } : style;
    if (line.width > 0) buildLine(points, line, false, entry.shape.closePath ?? true, vertices, indices);
}

/** From the shape's own space to the texture, 0 to 1 across its source. */
function textureMatrix(style: ConvertedFillStyle & { width?: number }, entry: PathShape): Matrix {
    const matrix = style.matrix ? style.matrix.clone().invert() : new Matrix();
    const { texture } = style;
    if (style.textureSpace === 'local') {
        const bounds = entry.shape.getBounds();
        if (style.width) bounds.pad(style.width);
        const toUnit = new Matrix(1 / bounds.width, 0, 0, 1 / bounds.height);
        toUnit.tx = -bounds.x / bounds.width;
        toUnit.ty = -bounds.y / bounds.height;
        matrix.append(toUnit);
        // A part of an atlas: 0 to 1 is that part, not the whole sheet.
        if (!texture.noFrame) prependUvs(matrix, texture);
    } else {
        matrix.scale(1 / texture.orig.width, 1 / texture.orig.height);
        prependUvs(matrix, texture);
    }
    if (entry.transform) matrix.append(entry.transform.clone().invert());
    return matrix;
}

function prependUvs(matrix: Matrix, { uvs }: Texture): void {
    matrix.prepend(
        new Matrix(uvs.x1 - uvs.x0, uvs.y1 - uvs.y0, uvs.x3 - uvs.x0, uvs.y3 - uvs.y0, uvs.x0, uvs.y0),
    );
}

interface Vertex {
    x: number;
    y: number;
    u: number;
    v: number;
}

/** The part of a polygon where `u` (or `v`) lies on one side of `at`. */
function cutAt(polygon: Vertex[], axis: 'u' | 'v', at: number, side: 1 | -1): Vertex[] {
    const out: Vertex[] = [];
    polygon.forEach((to, i) => {
        const from = polygon[(i + polygon.length - 1) % polygon.length]!;
        const a = (from[axis] - at) * side;
        const b = (to[axis] - at) * side;
        if (a < 0 !== b < 0) {
            const t = a / (a - b);
            out.push({
                x: from.x + (to.x - from.x) * t,
                y: from.y + (to.y - from.y) * t,
                u: from.u + (to.u - from.u) * t,
                v: from.v + (to.v - from.v) * t,
            });
        }
        if (b >= 0) out.push(to);
    });
    return out;
}

/**
 * The engine's textures end at their edge. Where a pattern should go on, its
 * triangles are cut along the edges and every part starts the picture again.
 */
function repeatTexture(positions: number[], uvs: number[], indices: number[], from: number): void {
    const triangles = indices.splice(from);
    for (let i = 0; i < triangles.length; i += 3) {
        const corners = triangles.slice(i, i + 3).map((index) => ({
            x: positions[index * 2]!,
            y: positions[index * 2 + 1]!,
            u: uvs[index * 2]!,
            v: uvs[index * 2 + 1]!,
        }));
        const range = (axis: 'u' | 'v'): [number, number] => {
            const values = corners.map((corner) => corner[axis]);
            return [Math.floor(Math.min(...values) + 1e-6), Math.ceil(Math.max(...values) - 1e-6)];
        };
        const [u0, u1] = range('u');
        const [v0, v1] = range('v');
        if (u0 === 0 && u1 === 1 && v0 === 0 && v1 === 1) {
            indices.push(...triangles.slice(i, i + 3));
            continue;
        }
        for (let u = u0; u < u1; u++) {
            const column = cutAt(cutAt(corners, 'u', u, 1), 'u', u + 1, -1);
            for (let v = v0; v < v1 && column.length; v++) {
                const cell = cutAt(cutAt(column, 'v', v, 1), 'v', v + 1, -1);
                const start = positions.length / 2;
                for (const corner of cell) {
                    positions.push(corner.x, corner.y);
                    uvs.push(corner.u - u, corner.v - v);
                }
                for (let k = 2; k < cell.length; k++) indices.push(start, start + k - 1, start + k);
            }
        }
    }
}

/** Fills `geometry` with everything in the instructions; `pixel` is the width of a pixel line. */
export function buildGeometry(
    instructions: readonly GraphicsInstruction[],
    geometry: StageGeometry,
    pixel: number,
): GeometryBatch[] {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const batches: GeometryBatch[] = [];

    const close = (texture: Texture, color: number, alpha: number, firstIndex: number): void => {
        const indexCount = indices.length - firstIndex;
        if (!indexCount) return;
        const source = texture === Texture.WHITE ? null : texture.source;
        const last = batches[batches.length - 1];
        if (last && last.source === source && last.color === color && last.alpha === alpha) {
            last.indexCount += indexCount;
        } else {
            batches.push({ firstIndex, indexCount, source, color, alpha });
        }
    };

    for (const instruction of instructions) {
        if (instruction.action === 'texture') {
            const { image, dx, dy, dw, dh, transform, alpha, tint } = instruction;
            const points = [dx, dy, dx + dw, dy, dx + dw, dy + dh, dx, dy + dh];
            transformPoints(points, transform);
            const start = positions.length / 2;
            positions.push(...points);
            const { x0, y0, x1, y1, x2, y2, x3, y3 } = image.uvs;
            uvs.push(x0, y0, x1, y1, x2, y2, x3, y3);
            const first = indices.length;
            indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
            close(image, tint, alpha, first);
            continue;
        }
        const { style } = instruction;
        for (const entry of shapesOf(instruction)) {
            const first = indices.length;
            const start = positions.length / 2;
            if (instruction.action === 'stroke') {
                addStroke(entry, instruction.style, pixel, positions, indices);
            } else {
                const { points, indices: triangles } = triangulate(entry);
                for (const value of points) positions.push(value);
                for (const index of triangles) indices.push(start + index);
            }
            if (style.texture === Texture.WHITE) {
                for (let i = start * 2; i < positions.length; i++) uvs.push(0);
            } else {
                const { a, b, c, d, tx, ty } = textureMatrix(style, entry);
                for (let i = start * 2; i < positions.length; i += 2) {
                    const x = positions[i]!;
                    const y = positions[i + 1]!;
                    uvs.push(a * x + c * y + tx, b * x + d * y + ty);
                }
                const repeats = !(style.fill instanceof FillGradient) && style.texture.noFrame;
                if (repeats) repeatTexture(positions, uvs, indices, first);
            }
            close(style.texture, style.color, style.alpha, first);
        }
    }

    geometry.positions = new Float32Array(positions);
    geometry.uvs = new Float32Array(uvs);
    geometry.indices = new Uint32Array(indices);
    geometry.update();
    return batches;
}
