import { uid } from '../utils.js';

/** Triangles kept by the engine and drawn by number: a Graphics, or a Mesh without a shader of its own. */
export class StageGeometry {
    readonly uid = uid();
    version = 0;
    destroyed = false;

    constructor(
        public positions: Float32Array = new Float32Array(),
        public uvs: Float32Array = new Float32Array(),
        public indices: Uint32Array = new Uint32Array(),
    ) {}

    /** Call after changing the arrays. */
    update(): void {
        this.version++;
    }

    destroy(): void {
        this.destroyed = true;
    }
}
