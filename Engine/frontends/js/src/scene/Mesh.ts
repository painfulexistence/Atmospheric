import { Bounds } from '../maths/Bounds.js';
import type { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import type { DisplayList } from '../renderer/DisplayList.js';
import { Geometry } from '../renderer/Geometry.js';
import { Texture } from '../textures/Texture.js';
import { warnOnce } from '../utils.js';
import { type BlendMode, type ContainerOptions, applyOptions } from './Container.js';
import { ViewContainer } from './ViewContainer.js';

export interface MeshGeometryOptions {
    positions?: Float32Array;
    uvs?: Float32Array;
    indices?: Uint32Array;
}

/** Triangles to draw a texture with. Call `update()` after moving their corners. */
export class MeshGeometry extends Geometry {
    constructor({ positions, uvs, indices }: MeshGeometryOptions = {}) {
        const corners = positions ?? new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
        super(corners, uvs ?? new Float32Array(corners.length), indices ?? new Uint32Array([0, 1, 2, 0, 2, 3]));
        if (!positions && !uvs) this.uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    }
}

export interface MeshOptions extends ContainerOptions {
    geometry: MeshGeometry;
    texture?: Texture;
    shader?: unknown;
    roundPixels?: boolean;
}

export class Mesh<G extends MeshGeometry = MeshGeometry> extends ViewContainer {
    geometry: G;
    texture: Texture;
    private readonly _bounds = new Bounds();

    constructor({ geometry, texture = Texture.WHITE, shader, ...options }: MeshOptions & { geometry: G }) {
        super();
        if (shader) warnOnce('A Mesh is drawn with its texture; shaders of your own are not supported.');
        this.geometry = geometry;
        this.texture = texture;
        applyOptions(this, options);
    }

    get bounds(): Bounds {
        const { positions } = this.geometry;
        this._bounds.clear().addVertexData(positions, 0, positions.length);
        return this._bounds;
    }

    private get triangles(): number[][] {
        const { positions, indices } = this.geometry;
        const out: number[][] = [];
        for (let i = 0; i < indices.length; i += 3) {
            out.push([0, 1, 2].flatMap((k) => {
                const at = indices[i + k]! * 2;
                return [positions[at]!, positions[at + 1]!];
            }));
        }
        return out;
    }

    override maskPieces(): number[][] {
        return this.triangles;
    }

    override containsPoint({ x, y }: PointData): boolean {
        if (!this.bounds.containsPoint(x, y)) return false;
        return this.triangles.some(([ax, ay, bx, by, cx, cy]) => {
            const side = (x0: number, y0: number, x1: number, y1: number): number =>
                Math.sign((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
            const sides = [side(ax!, ay!, bx!, by!), side(bx!, by!, cx!, cy!), side(cx!, cy!, ax!, ay!)];
            return !(sides.includes(1) && sides.includes(-1));
        });
    }

    protected override drawSelf(list: DisplayList, world: Matrix, tint: number, alpha: number, blend: BlendMode): void {
        const { geometry, texture } = this;
        list.geometry(geometry, 0, geometry.indices.length, texture.source, world, tint, alpha, blend);
    }
}

export interface PlaneGeometryOptions {
    width?: number;
    height?: number;
    verticesX?: number;
    verticesY?: number;
}

/** A grid whose corners can be pulled about. */
export class PlaneGeometry extends MeshGeometry {
    constructor({ width = 100, height = 100, verticesX = 10, verticesY = 10 }: PlaneGeometryOptions = {}) {
        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        for (let y = 0; y < verticesY; y++) {
            for (let x = 0; x < verticesX; x++) {
                const u = x / (verticesX - 1);
                const v = y / (verticesY - 1);
                positions.push(u * width, v * height);
                uvs.push(u, v);
                if (x === verticesX - 1 || y === verticesY - 1) continue;
                const at = y * verticesX + x;
                indices.push(at, at + 1, at + verticesX, at + 1, at + verticesX + 1, at + verticesX);
            }
        }
        super({
            positions: new Float32Array(positions),
            uvs: new Float32Array(uvs),
            indices: new Uint32Array(indices),
        });
    }
}

export interface MeshPlaneOptions extends Omit<MeshOptions, 'geometry'> {
    texture: Texture;
    verticesX?: number;
    verticesY?: number;
}

/** A picture on a grid, to bend it. */
export class MeshPlane extends Mesh<PlaneGeometry> {
    constructor({ texture, verticesX, verticesY, ...options }: MeshPlaneOptions) {
        const { width, height } = texture;
        super({ ...options, texture, geometry: new PlaneGeometry({ width, height, verticesX, verticesY }) });
    }
}
