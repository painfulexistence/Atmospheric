import type { TextureSource } from '../textures/TextureSource.js';
import { uid } from '../utils.js';

/** Triangles that share a texture, a colour and an opacity. */
export interface GeometryPart {
    firstIndex: number;
    indexCount: number;
    /** null for plain white */
    source: TextureSource | null;
    color: number;
    alpha: number;
}

/** Renderers that may have a copy of a geometry. */
export const geometryUsers = new Set<{ _dropGeometry(uid: number): void }>();
const collected = new FinalizationRegistry<number>((id) => {
    for (const user of geometryUsers) user._dropGeometry(id);
});

/** Triangles kept by the engine and drawn by number: a Graphics, or a Mesh without a shader of its own. */
export class StageGeometry {
    readonly uid = uid();
    version = 0;
    destroyed = false;
    /** What a Graphics is made of; empty for the triangles of a Mesh. */
    parts: GeometryPart[] = [];

    constructor(
        public positions: Float32Array = new Float32Array(),
        public uvs: Float32Array = new Float32Array(),
        public indices: Uint32Array = new Uint32Array(),
    ) {
        collected.register(this, this.uid, this);
    }

    /** Call after changing the arrays. */
    update(): void {
        this.version++;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        collected.unregister(this);
        for (const user of geometryUsers) user._dropGeometry(this.uid);
    }
}
