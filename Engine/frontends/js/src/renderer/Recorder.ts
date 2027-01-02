import { Matrix } from '../maths/Matrix.js';
import { showGeometry, showNothing } from '../scene/nodes.js';
import type { UVs } from '../textures/Texture.js';
import type { TextureSource } from '../textures/TextureSource.js';
import { DisplayList } from './DisplayList.js';
import type { Renderer } from './Renderer.js';
import { StageGeometry } from './StageGeometry.js';

const UNMOVED = new Matrix();
const geometries = new WeakMap<object, StageGeometry>();

/** Takes down the rectangles a view draws as triangles that the engine keeps for it. */
export class Recorder extends DisplayList {
    private readonly positions: number[] = [];
    private readonly uvs: number[] = [];
    private readonly sources: (TextureSource | null)[] = [];

    /** What `draw` draws is what `owner` shows from now on, in the row `id`. */
    static record(renderer: Renderer, id: number, owner: object, draw: (list: DisplayList, world: Matrix) => void): void {
        const recorder = new Recorder(renderer);
        draw(recorder, UNMOVED);
        const { positions, uvs, sources } = recorder;
        if (!sources.length) {
            showNothing(id);
            return;
        }
        let geometry = geometries.get(owner);
        if (!geometry) geometries.set(owner, (geometry = new StageGeometry()));
        geometry.positions = new Float32Array(positions);
        geometry.uvs = new Float32Array(uvs);
        geometry.indices = new Uint32Array(sources.length * 6);
        geometry.parts = [];
        sources.forEach((source, i) => {
            geometry.indices.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6);
            const last = geometry.parts.at(-1);
            if (last && last.source === source) last.indexCount += 6;
            else geometry.parts.push({ firstIndex: i * 6, indexCount: 6, source, color: 0xffffff, alpha: 1 });
        });
        geometry.update();
        showGeometry(id, renderer._geometryId(geometry));
    }

    override quad(
        source: TextureSource | null,
        { a, b, c, d, tx, ty }: Matrix,
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        { x0: u0, y0: v0, x1: u1, y1: v1, x2: u2, y2: v2, x3: u3, y3: v3 }: UVs,
    ): void {
        const corner = (x: number, y: number): void => {
            this.positions.push(a * x + c * y + tx, b * x + d * y + ty);
        };
        corner(x0, y0);
        corner(x1, y0);
        corner(x1, y1);
        corner(x0, y1);
        this.uvs.push(u0, v0, u1, v1, u2, v2, u3, v3);
        this.sources.push(source);
    }
}
