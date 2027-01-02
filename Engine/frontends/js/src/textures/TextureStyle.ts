import { EventEmitter } from 'eventemitter3';
import { uid } from '../utils.js';

export type ScaleMode = 'nearest' | 'linear';
export type WrapMode = 'clamp-to-edge' | 'repeat' | 'mirror-repeat';

export interface TextureStyleOptions {
    scaleMode?: ScaleMode;
    magFilter?: ScaleMode;
    minFilter?: ScaleMode;
    mipmapFilter?: ScaleMode;
    addressMode?: WrapMode;
    addressModeU?: WrapMode;
    addressModeV?: WrapMode;
    addressModeW?: WrapMode;
    maxAnisotropy?: number;
}

/** How a texture is read between its pixels and past its edges. */
export class TextureStyle extends EventEmitter {
    static defaultOptions: { scaleMode: ScaleMode; addressMode: WrapMode } = {
        scaleMode: 'linear',
        addressMode: 'clamp-to-edge',
    };

    readonly uid = uid();
    readonly _resourceType = 'textureSampler';
    addressModeU: WrapMode;
    addressModeV: WrapMode;
    destroyed = false;
    private _scaleMode: ScaleMode;

    constructor(options: TextureStyleOptions = {}) {
        super();
        const addressMode = options.addressMode ?? TextureStyle.defaultOptions.addressMode;
        this.addressModeU = options.addressModeU ?? addressMode;
        this.addressModeV = options.addressModeV ?? addressMode;
        this._scaleMode = options.scaleMode ?? options.magFilter ?? TextureStyle.defaultOptions.scaleMode;
    }

    get scaleMode(): ScaleMode {
        return this._scaleMode;
    }
    set scaleMode(value: ScaleMode) {
        if (value === this._scaleMode) return;
        this._scaleMode = value;
        this.update();
    }
    get magFilter(): ScaleMode {
        return this._scaleMode;
    }
    set magFilter(value: ScaleMode) {
        this.scaleMode = value;
    }
    get minFilter(): ScaleMode {
        return this._scaleMode;
    }
    set minFilter(value: ScaleMode) {
        this.scaleMode = value;
    }

    get addressMode(): WrapMode {
        return this.addressModeU;
    }
    set addressMode(value: WrapMode) {
        this.addressModeU = value;
        this.addressModeV = value;
    }

    /** Whether past its edges a texture goes on as it ended. */
    get _staysInside(): boolean {
        return this.addressModeU === 'clamp-to-edge' && this.addressModeV === 'clamp-to-edge';
    }

    /** CanvasSampling in canvas_shader.hpp. */
    get _sampling(): number {
        let bits = this._scaleMode === 'nearest' ? 1 : 0;
        if (this.addressModeU !== 'clamp-to-edge') bits |= this.addressModeU === 'repeat' ? 2 : 8;
        if (this.addressModeV !== 'clamp-to-edge') bits |= this.addressModeV === 'repeat' ? 4 : 16;
        return bits;
    }

    update(): void {
        this.emit('change', this);
    }

    destroy(): void {
        this.destroyed = true;
        this.removeAllListeners();
    }
}
