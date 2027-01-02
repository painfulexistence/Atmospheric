import type { EngineModule } from '../engine/module.js';
import type { Container } from '../scene/Container.js';
import {
    columnsHome,
    copyColumns,
    flushColumns,
    hasChanges,
    moveColumns,
    needsDescription,
    setSlotTexture,
    sourceIn,
} from '../scene/nodes.js';
import type { Renderer } from './Renderer.js';

/** Containers whose children changed since the engine was told of them. */
export const restructured: Container[] = [];

/** Goes up whenever the columns move to another engine, which then knows nothing of any container. */
let generation = 0;

/** Something that draws more than its children: what it shows has to be described to the engine. */
interface View extends Container {
    _describe(renderer: Renderer): void;
}

/** Tells an engine what it cannot read in the columns of the scene (nodes.ts), just before it draws. */
export class SceneLink {
    private readonly engine: EngineModule;
    private lists = new Uint32Array(256);
    private length = 0;
    private free: (() => void) | null = null;

    constructor(private readonly renderer: Renderer) {
        this.engine = renderer.engine;
    }

    /** Gets everything below `root` ready to be drawn with `DisplayList.branch`. `blend` is what it inherits. */
    prepare(root: Container, blend: number): void {
        if (!columnsHome()) {
            generation++;
            restructured.length = 0;
            moveColumns(this.engine);
        }
        const isHome = columnsHome() === this.engine;
        if (!isHome || hasChanges()) this.renderer._hasChanged = true;
        const textures = isHome ? null : this.copy(root);
        if (isHome) this.sync(root);

        const { engine } = this;
        let at = engine.prepareScene(root._id, blend) >>> 2;
        while (engine.HEAPU32[at]! > 0) {
            const from = engine.HEAPU32[at + 1]! >>> 2;
            this.describe(root, engine.HEAPU32.slice(from, from + engine.HEAPU32[at]!));
            if (!isHome) this.copy(root);
            at = engine.prepareScene(root._id, blend) >>> 2;
        }
        const from = engine.HEAPU32[at + 3]! >>> 2;
        for (const slot of engine.HEAPU32.slice(from, from + engine.HEAPU32[at + 2]!)) {
            const source = sourceIn(slot);
            const id = (source && this.renderer._textureId(source)) ?? 0;
            const nearest = source?.scaleMode === 'nearest';
            if (textures === null) this.renderer._hasChanged = setSlotTexture(slot, id, nearest) || this.renderer._hasChanged;
            else engine.HEAPU32[(textures >>> 2) + slot] = nearest ? id | (1 << 31) : id;
        }
    }

    /** Asks views what they show. `paths` says where they are: how deep, and then which child at every step. */
    private describe(root: Container, paths: Uint32Array): void {
        for (let i = 0; i < paths.length; ) {
            const end = i + 1 + paths[i]!;
            let at: Container = root;
            for (i++; i < end; i++) at = at.children[paths[i]!]!;
            (at as View)._describe(this.renderer);
        }
    }

    /** Passes on which containers have other children now. */
    private sync(root: Container): void {
        flushColumns(this.engine);
        if (root._known !== generation) this.list(root, true);
        // Sorting adds to these.
        for (let i = 0; i < restructured.length; i++) {
            const container = restructured[i]!;
            if (!container.destroyed) this.list(container, true);
            container._isRestructured = false;
        }
        restructured.length = 0;
        this.send();
    }

    /** Writes down the children of a container, and of those below that were not known yet. */
    private list(container: Container, asKnown: boolean): void {
        if (asKnown) container._known = generation;
        if (container.sortableChildren) container.sortChildren();
        const { children } = container;
        const count = children.length;
        if (this.length + count + 2 > this.lists.length) {
            const grown = new Uint32Array(Math.max(this.lists.length * 2, this.length + count + 2));
            grown.set(this.lists);
            this.lists = grown;
        }
        const { lists } = this;
        let at = this.length;
        lists[at++] = container._id;
        lists[at++] = count;
        for (let i = 0; i < count; i++) lists[at++] = children[i]!._id;
        this.length = at;
        for (let i = 0; i < count; i++) {
            const child: Container = children[i]!;
            if (asKnown && child._known === generation) continue;
            if (child.children.length) this.list(child, asKnown);
            else if (asKnown) child._known = generation;
        }
    }

    private send(): void {
        if (!this.length) return;
        this.renderer._hasChanged = true;
        const { engine } = this;
        const pointer = engine._malloc(this.length * 4);
        engine.HEAPU32.set(this.lists.subarray(0, this.length), pointer >>> 2);
        engine.setSceneChildren(pointer, this.length);
        engine._free(pointer);
        this.length = 0;
    }

    /** With the columns in another engine, this one gets a copy of them every time. Returns where its textures are. */
    private copy(root: Container): number {
        const describeAll = (container: Container): void => {
            if ('_describe' in container && needsDescription(container._id)) {
                (container as View)._describe(this.renderer);
            }
            for (const child of container.children) describeAll(child);
        };
        describeAll(root);
        const old = this.free;
        const copied = copyColumns(this.engine);
        this.free = copied.free;
        old?.();
        this.engine.releaseSceneNode(root._id);
        this.list(root, false);
        this.send();
        return copied.textures;
    }

    destroy(): void {
        this.free?.();
        this.free = null;
        if (columnsHome() === this.engine) moveColumns(null);
    }
}
