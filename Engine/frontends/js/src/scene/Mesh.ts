import type { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import type { PointData } from '../maths/Point.js';
import { Buffer, BufferUsage } from '../renderer/Buffer.js';
import type { DisplayList, ListTarget } from '../renderer/DisplayList.js';
import { Geometry, type Topology } from '../renderer/Geometry.js';
import { Shader } from '../renderer/Shader.js';
import { State } from '../renderer/State.js';
import { UniformGroup } from '../renderer/UniformGroup.js';
import type { Given } from '../renderer/encodeShader.js';
import { Texture } from '../textures/Texture.js';
import { meshPrograms } from './meshPrograms.js';
import { type BlendMode, type ContainerOptions, SPECIAL_DRAWING, applyOptions } from './Container.js';
import { ViewContainer } from './ViewContainer.js';

export interface MeshGeometryOptions {
    positions?: Float32Array;
    uvs?: Float32Array;
    indices?: Uint32Array;
    topology?: Topology;
}

/** Triangles to draw a texture with. Call `update()` after moving their corners. */
export class MeshGeometry extends Geometry {
    constructor({ positions, uvs, indices, topology }: MeshGeometryOptions = {}) {
        const square = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
        const corners = positions ?? square;
        const vertex = (data: Float32Array): { buffer: Buffer; format: 'float32x2' } => ({
            buffer: new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
            format: 'float32x2',
        });
        super({
            attributes: {
                aPosition: vertex(corners),
                aUV: vertex(uvs ?? (positions ? new Float32Array(corners.length) : square.slice())),
            },
            indexBuffer: indices ?? new Uint32Array([0, 1, 2, 0, 2, 3]),
            topology,
        });
    }

    get positions(): Float32Array {
        return this.getBuffer('aPosition').data as Float32Array;
    }
    set positions(value: Float32Array) {
        this.getBuffer('aPosition').data = value;
    }
    get uvs(): Float32Array {
        return this.getBuffer('aUV').data as Float32Array;
    }
    set uvs(value: Float32Array) {
        this.getBuffer('aUV').data = value;
    }
    get indices(): Uint32Array {
        return this.indexBuffer!.data as Uint32Array;
    }
    set indices(value: Uint32Array) {
        this.indexBuffer!.data = value;
    }
}

export interface MeshOptions<G extends Geometry = Geometry, S extends Shader = Shader> extends ContainerOptions {
    geometry: G;
    texture?: Texture;
    /** Draws the geometry instead of showing the texture on it. */
    shader?: S | null;
    state?: State;
    roundPixels?: boolean;
}

// What the shader of a mesh is told about where it is, under PixiJS's names.
const globalUniforms = new UniformGroup({
    uProjectionMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
    uWorldTransformMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
    uWorldColorAlpha: { value: new Float32Array([1, 1, 1, 1]), type: 'vec4<f32>' },
    uResolution: { type: 'vec2<f32>' },
});
const localUniforms = new UniformGroup({
    uTransformMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
    uColor: { type: 'vec4<f32>' },
    uRound: { value: 0, type: 'f32' },
});
/** For meshes that show a texture, when the engine cannot simply draw their triangles. */
const textureUniforms = new UniformGroup({ uTextureMatrix: { value: new Matrix(), type: 'mat3x3<f32>' } });
let pictureShader: Shader | undefined;

/** Whether coordinates of `texture` are those of its source, and stay within it. */
function coversSource({ noFrame, trim, rotate, source }: Texture): boolean {
    return noFrame && !trim && !rotate && source.style._staysInside;
}

/** From coordinates of a texture, 0 to 1, to those of its source. */
function placeInSource({ uvs, trim, orig }: Texture, out: Matrix): void {
    out.set(uvs.x1 - uvs.x0, uvs.y1 - uvs.y0, uvs.x3 - uvs.x0, uvs.y3 - uvs.y0, uvs.x0, uvs.y0);
    if (!trim) return;
    const { x, y, width, height } = trim;
    out.append(new Matrix(orig.width / width, 0, 0, orig.height / height, -x / width, -y / height));
}

const automatic: Record<string, UniformGroup> = { globalUniforms, localUniforms };

/** A geometry drawn with a texture, or with a shader of the game's own. */
export class Mesh<G extends Geometry = MeshGeometry, S extends Shader = Shader> extends ViewContainer {
    geometry: G;
    texture: Texture;
    shader: S | null;
    state: State;

    constructor({ geometry, texture = Texture.WHITE, shader = null, state, ...options }: MeshOptions<G, S>) {
        super();
        // All of it may be changed at any time, down to the corners.
        this._setSpecial(SPECIAL_DRAWING, true);
        this.geometry = geometry;
        this.texture = texture;
        this.shader = shader;
        this.state = state ?? State.for2d();
        applyOptions(this, options);
    }

    get bounds(): Bounds {
        return this.geometry.bounds;
    }

    private get triangles(): number[][] {
        const { positions, indices } = this.geometry._toStage();
        const out: number[][] = [];
        for (let i = 0; i + 2 < indices.length; i += 3) {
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
        const { geometry, texture, state } = this;
        const mode = state.blend ? blend : 'none';
        if (!this.shader && state._isPlain && coversSource(texture)) {
            const triangles = geometry._toStage();
            list.geometry(triangles, 0, triangles.indices.length, texture.source, world, tint, alpha, mode);
            return;
        }
        const shader = this.shader ?? (pictureShader ??= new Shader(meshPrograms));
        list.shader(shader, geometry, mode, (target) => this.describe(list, target, world, tint, alpha), state);
    }

    private describe(list: DisplayList, target: ListTarget, world: Matrix, tint: number, alpha: number): Given {
        const { scale } = target;
        const width = target.width / scale;
        const height = target.height / scale;
        // OpenGL draws the first row of a texture at the bottom.
        const up = target.source && list.renderer.name === 'webgl' ? 1 : -1;
        const global = globalUniforms.uniforms;
        global.uProjectionMatrix.set(2 / width, 0, 0, (2 * up) / height, -1, -up);
        global.uProjectionMatrix.append(new Matrix(1, 0, 0, 1, -target.x / scale, -target.y / scale));
        global.uResolution.set([width, height]);
        const local = localUniforms.uniforms;
        local.uTransformMatrix.copyFrom(world).scale(1 / scale, 1 / scale);
        local.uColor.set([16, 8, 0].map((shift) => (((tint >> shift) & 255) / 255) * alpha));
        local.uColor[3] = alpha;
        local.uRound = this.roundPixels ? 1 : 0;
        const uniforms = [globalUniforms, localUniforms];
        const find: Given['find'] = ({ group, name }) => (group < 2 ? automatic[name] : undefined);
        if (this.shader) {
            const { resources } = this.shader;
            return { uniforms, find: (binding) => (binding.name in resources ? undefined : find(binding)) };
        }
        const { texture } = this;
        placeInSource(texture, textureUniforms.uniforms.uTextureMatrix);
        const own: Record<string, unknown> = { uTexture: texture, uSampler: texture, textureUniforms };
        return {
            uniforms: [...uniforms, textureUniforms],
            textures: { uTexture: texture.source },
            find: (binding) => find(binding) ?? own[binding.name],
        };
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

export interface MeshPlaneOptions extends Omit<MeshOptions, 'geometry' | 'shader'> {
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
