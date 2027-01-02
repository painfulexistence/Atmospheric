import { Bounds } from '../maths/Bounds.js';
import { Matrix } from '../maths/Matrix.js';
import type { DisplayList, ListTarget } from '../renderer/DisplayList.js';
import { Geometry } from '../renderer/Geometry.js';
import type { Renderer } from '../renderer/Renderer.js';
import { UniformGroup } from '../renderer/UniformGroup.js';
import type { BlendMode, Container } from '../scene/Container.js';
import type { Sprite } from '../scene/Sprite.js';
import { Texture } from '../textures/Texture.js';
import { TexturePool } from '../textures/TexturePool.js';
import { AlphaFilter } from './AlphaFilter.js';
import { blendModeFilter } from './BlendModeFilter.js';
import type { Filter } from './Filter.js';

/** Where the last filter of a container draws to: whatever the container itself is drawn on. */
export class FilterOutput {}

/** What a filter draws to: a texture, or the output it was handed. */
export type RenderSurface = Texture | FilterOutput;

interface FilteredBranch {
    list: DisplayList;
    filters: readonly Filter[];
    /** What is filtered, in points. */
    bounds: Bounds;
    resolution: number;
    input: Texture;
    /** What is behind, for filters that ask for it. */
    back: Texture;
    antialias: boolean;
    output: RenderSurface;
    /** From `worldTransform`s to points of what is being drawn. */
    toPoints: Matrix;
}

const four = (): { value: Float32Array; type: 'vec4<f32>' } => ({ value: new Float32Array(4), type: 'vec4<f32>' });

const corners = new Geometry({
    attributes: { aPosition: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]) },
    indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
});

/** Draws branches of the scene into textures and runs filters over them. */
export class FilterSystem {
    private readonly branches: FilteredBranch[] = [];
    // In the order of GlobalFilterUniforms, the struct that WGSL filters declare.
    private readonly frame = new UniformGroup({
        uInputSize: four(),
        uInputPixel: four(),
        uInputClamp: four(),
        uOutputFrame: four(),
        uGlobalFrame: four(),
        uOutputTexture: four(),
    });
    private passthrough?: Filter;

    constructor(readonly renderer: Renderer) {}

    /**
     * From here to `pop`, the list draws what `filters` are for. False when there is
     * nothing to filter, and then there is nothing to pop.
     *
     * `world` leads from `container` to the list; `area`, in the list, narrows down
     * what has to be filtered.
     */
    _push(
        list: DisplayList,
        container: Container,
        world: Matrix,
        all: readonly Filter[],
        area: Bounds | null = null,
    ): boolean {
        const filters = all.filter(({ enabled }) => enabled);
        if (!filters.length) return false;

        const { scale } = list.target;
        const bounds = new Bounds();
        if (container.filterArea) bounds.addRect(container.filterArea, world);
        else container._addBounds(bounds, world);
        if (area) bounds.addBoundsMask(area);
        bounds.scale(1 / scale);
        const toPoints = world.clone().append(container.worldTransform.clone().invert()).scale(1 / scale, 1 / scale);
        return this.begin(list, filters, bounds, toPoints);
    }

    private begin(list: DisplayList, filters: readonly Filter[], bounds: Bounds, toPoints: Matrix): boolean {
        const { root, scale } = list.target;
        const resolution = this.frameBounds(bounds, filters, root.scale, root);
        if (!resolution) return false;

        // As smooth as what it will be drawn on, when every filter agrees to that.
        const antialias = filters.every((filter) => filter.antialias === 'on' || (filter.antialias === 'inherit' && root.antialias));
        const { width, height } = bounds;
        const input = TexturePool.getOptimalTexture({ width, height, resolution, antialias });
        const pixelWidth = Math.ceil(bounds.width * resolution - 1e-6);
        const pixelHeight = Math.ceil(bounds.height * resolution - 1e-6);
        list.pushTarget(
            {
                source: input.source,
                x: bounds.minX * scale,
                y: bounds.minY * scale,
                width: (pixelWidth / resolution) * scale,
                height: (pixelHeight / resolution) * scale,
                pixelWidth,
                pixelHeight,
                scale,
                antialias,
            },
            root,
            [0, 0, 0, 0],
        );
        const output = new FilterOutput();
        this.branches.push({ list, filters, bounds, resolution, input, back: Texture.EMPTY, antialias, output, toPoints });
        return true;
    }

    /** Copies what is behind a branch from what it is about to be drawn on. */
    private copyBehind({ list, bounds, input }: FilteredBranch): Texture {
        const { target } = list;
        const resolution = target.pixelWidth / (target.width / target.scale);
        const { width, height } = bounds;
        // The same part of it is in use as of the input, so that one coordinate fits both.
        const { source } = input;
        const back = TexturePool._getTexture(
            Math.round(source.width * resolution),
            Math.round(source.height * resolution),
            { width, height, resolution },
        );
        list.copyTarget(
            back.source,
            Math.floor((bounds.minX - target.x / target.scale) * resolution + 1e-6),
            Math.floor((bounds.minY - target.y / target.scale) * resolution + 1e-6),
            Math.ceil(width * resolution - 1e-6),
            Math.ceil(height * resolution - 1e-6),
        );
        return back;
    }

    /** Draws something with a blend mode that only a shader can do. `bounds` is where, in the list. */
    _blend(list: DisplayList, mode: BlendMode, bounds: Bounds, draw: () => void): void {
        bounds.scale(1 / list.target.scale);
        if (!this.begin(list, [blendModeFilter(mode)], bounds, new Matrix())) return;
        draw();
        this._pop();
    }

    /** Fits what is to be filtered to whole pixels, in place. Returns their resolution, or 0 for nothing. */
    private frameBounds(bounds: Bounds, filters: readonly Filter[], rootResolution: number, root: ListTarget | null): number {
        let resolution = Infinity;
        let padding = 0;
        for (const filter of filters) {
            resolution = Math.min(resolution, filter.resolution === 'inherit' ? rootResolution : filter.resolution);
            padding += filter.padding;
        }
        if (root && filters.every(({ clipToViewport }) => clipToViewport)) {
            const { x, y, width, height, scale } = root;
            bounds.addBoundsMask(new Bounds(x / scale, y / scale, (x + width) / scale, (y + height) / scale));
        }
        if (!bounds.isPositive) return 0;
        bounds.scale(resolution);
        bounds.set(Math.floor(bounds.minX), Math.floor(bounds.minY), Math.ceil(bounds.maxX), Math.ceil(bounds.maxY));
        bounds.scale(1 / resolution).pad(Math.trunc(padding));
        return resolution;
    }

    /** Runs the filters over what was drawn since `_push`. */
    _pop(): void {
        const branch = this.branches.at(-1)!;
        const { list, bounds, resolution } = branch;
        list.popTarget();
        if (branch.filters.some(({ blendRequired }) => blendRequired)) branch.back = this.copyBehind(branch);
        if (list.masks) {
            // Masks cut triangles before they are drawn, and here a shader makes the
            // picture: finish it apart, and then draw that under the masks.
            const { scale } = list.target;
            const { minX, minY, width, height } = bounds;
            const blend = branch.filters.at(-1)!.blendMode;
            list.apart(minX * scale, minY * scale, width * scale, height * scale, resolution / scale, blend, (into) => {
                branch.output = into;
                this.run(branch, true);
            });
        } else {
            this.run(branch, false);
        }
        TexturePool.returnTexture(branch.input);
        TexturePool.returnTexture(branch.back);
        this.branches.pop();
    }

    private run(branch: FilteredBranch, clear: boolean): void {
        const { filters, input, output } = branch;
        let from = input;
        let spare: Texture | null = null;
        filters.forEach((filter, i) => {
            if (i === filters.length - 1) {
                filter.apply(this, from, output, clear);
                return;
            }
            const to: Texture = spare ?? TexturePool.getSameSizeTexture(input, branch.antialias);
            filter.apply(this, from, to, true);
            spare = from;
            from = to;
        });
        for (const texture of [spare, from]) if (texture && texture !== input) TexturePool.returnTexture(texture);
    }

    /** One pass: runs the filter's shader over `input` and draws the result on `output`. */
    applyFilter(filter: Filter, input: Texture, output: RenderSurface, clear: boolean): void {
        const branch = this.branches.at(-1)!;
        const { list, bounds, back } = branch;
        const isLast = output === branch.output;
        const isApart = output instanceof Texture;
        if (isApart && !isLast) {
            const { source, frame } = output;
            const { resolution } = source;
            const pixelWidth = Math.ceil(frame.width * resolution - 1e-6);
            const pixelHeight = Math.ceil(frame.height * resolution - 1e-6);
            const area = { x: 0, y: 0, width: pixelWidth / resolution, height: pixelHeight / resolution };
            const { root } = list.target;
            const { antialias } = source;
            const target = { source, ...area, pixelWidth, pixelHeight, scale: 1, antialias };
            list.pushTarget(target, root, clear ? [0, 0, 0, 0] : null);
        }

        this.passthrough ??= new AlphaFilter();
        const shader = filter.enabled ? filter : this.passthrough;
        // Drawn into a texture of its own, the last one is blended when that is drawn.
        const blend = !filter._state.blend || (isLast && isApart) ? 'none' : filter.blendMode;
        list.shader(shader, corners, blend, (target) => {
            this.describe(input, isLast ? bounds : null, target);
            return {
                uniforms: [this.frame],
                textures: { uTexture: input.source, ...(filter.blendRequired && { uBackTexture: back.source }) },
                find: ({ group, binding }) => (group === 0 ? [this.frame, input, input, back][binding] : undefined),
            };
        });
        if (isApart && !isLast) list.popTarget();
    }

    /** Fills in the uniforms every filter gets. With `bounds`, the picture goes back to its place. */
    private describe(input: Texture, bounds: Bounds | null, target: ListTarget): void {
        const { uInputSize, uInputPixel, uInputClamp, uOutputFrame, uGlobalFrame, uOutputTexture } = this.frame.uniforms;
        const { source, frame } = input;
        const { width, height, pixelWidth, pixelHeight } = source;
        uInputSize.set([width, height, 1 / width, 1 / height]);
        uInputPixel.set([pixelWidth, pixelHeight, 1 / pixelWidth, 1 / pixelHeight]);
        uInputClamp.set([
            0.5 / pixelWidth,
            0.5 / pixelHeight,
            frame.width / width - 0.5 / pixelWidth,
            frame.height / height - 0.5 / pixelHeight,
        ]);

        const { scale, root } = target;
        // Where a texture that is drawn on lies in the scene. The canvas is at its origin.
        const offsetX = bounds && target.source ? target.x / scale : 0;
        const offsetY = bounds && target.source ? target.y / scale : 0;
        uOutputFrame.set([
            (bounds?.minX ?? 0) - offsetX,
            (bounds?.minY ?? 0) - offsetY,
            frame.width,
            frame.height,
        ]);
        const resolution = target.pixelWidth / (target.width / scale);
        uGlobalFrame.set([
            offsetX * resolution,
            offsetY * resolution,
            (root.width / root.scale) * resolution,
            (root.height / root.scale) * resolution,
        ]);
        // OpenGL draws the first row of a texture at the bottom.
        const up = target.source && this.renderer.name === 'webgl' ? 1 : -1;
        uOutputTexture.set([target.width / scale, target.height / scale, up, 0]);
    }

    /** Leads from the coordinates of the filter's input texture, 0 to 1, to those of a sprite's picture. */
    calculateSpriteMatrix(out: Matrix, sprite: Sprite): Matrix {
        const { input, bounds, toPoints } = this.branches.at(-1)!;
        const { source } = input;
        const { orig } = sprite.texture;
        return out
            .set(source.width, 0, 0, source.height, bounds.minX, bounds.minY)
            .prepend(toPoints.clone().append(sprite.worldTransform).invert())
            .scale(1 / orig.width, 1 / orig.height)
            .translate(sprite.anchor.x, sprite.anchor.y);
    }

    /** A new texture with the picture of `texture` after the filters. It belongs to TexturePool. */
    generateFilteredTexture({ texture, filters: all }: { texture: Texture; filters: readonly Filter[] }): Texture {
        const filters = all.filter(({ enabled }) => enabled);
        const bounds = new Bounds();
        bounds.addRect(texture.frame);
        const resolution = filters.length && this.frameBounds(bounds, filters, texture.source.resolution, null);
        if (!resolution) return texture;
        const output = TexturePool.getOptimalTexture({ width: bounds.width, height: bounds.height, resolution });
        this.renderer._drawNow((list) => {
            // `output` is a texture like any between two filters, not the place of a container.
            const place = { list, filters, bounds, resolution, toPoints: new Matrix() };
            const own = { input: texture, back: Texture.EMPTY, antialias: false, output: new FilterOutput() };
            const branch = { ...place, ...own };
            this.branches.push(branch);
            this.run({ ...branch, output }, true);
            this.branches.pop();
        });
        return output;
    }
}
