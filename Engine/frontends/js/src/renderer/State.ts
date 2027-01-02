import type { BlendMode } from '../scene/Container.js';
import { warnOnce } from '../utils.js';

/** How a shader's colours meet what is there. In 2D there is no depth and no culling. */
export class State {
    blend = true;
    private _blendMode: BlendMode = 'normal';

    get blendMode(): BlendMode {
        return this._blendMode;
    }
    set blendMode(value: BlendMode) {
        this.blend = value !== 'none';
        this._blendMode = value;
    }

    get depthTest(): boolean {
        return false;
    }
    set depthTest(value: boolean) {
        if (value) warnOnce('The stage has no depth: meshes are drawn in the order of the scene.');
    }
    depthMask = false;

    get culling(): boolean {
        return false;
    }
    set culling(value: boolean) {
        if (value) warnOnce('Meshes on the stage are drawn from both sides.');
    }
    get cullMode(): 'none' | 'front' | 'back' {
        return 'none';
    }
    set cullMode(value: 'none' | 'front' | 'back') {
        this.culling = value !== 'none';
    }

    static for2d(): State {
        return new State();
    }
}
