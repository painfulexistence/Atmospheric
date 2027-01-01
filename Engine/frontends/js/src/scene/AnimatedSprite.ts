import { Texture, type TextureSourceLike } from '../textures/Texture.js';
import { Ticker, UPDATE_PRIORITY } from '../Ticker.js';
import type { DestroyOptions } from './Container.js';
import { Sprite, type SpriteOptions } from './Sprite.js';

/** A frame that stays for `time` milliseconds. */
export interface FrameObject {
    texture: Texture;
    time: number;
}
export type AnimatedSpriteFrames = Texture[] | FrameObject[];

export interface AnimatedSpriteOptions extends Omit<SpriteOptions, 'texture'> {
    textures: AnimatedSpriteFrames;
    animationSpeed?: number;
    loop?: boolean;
    autoUpdate?: boolean;
    autoPlay?: boolean;
    updateAnchor?: boolean;
    onComplete?: () => void;
    onFrameChange?: (frame: number) => void;
    onLoop?: () => void;
}

/** Plays a list of textures, `animationSpeed` of them per tick of 1/60 s. */
export class AnimatedSprite extends Sprite {
    animationSpeed = 1;
    loop = true;
    updateAnchor = false;
    onComplete?: () => void;
    onFrameChange?: (frame: number) => void;
    onLoop?: () => void;

    private _textures: Texture[] = [];
    private _durations: number[] | null = null;
    private _autoUpdate = true;
    private _playing = false;
    private _connected = false;
    private _time = 0;
    private _shown = -1;

    constructor(options: AnimatedSpriteOptions | AnimatedSpriteFrames, autoUpdate = true) {
        const own = Array.isArray(options) ? { textures: options, autoUpdate } : options;
        const { textures, animationSpeed, loop, autoPlay, updateAnchor, onComplete, onFrameChange, onLoop, ...rest } = own;
        const { autoUpdate: auto = true, ...sprite } = rest as SpriteOptions & { autoUpdate?: boolean };
        const first = textures[0];
        super({ ...sprite, texture: first instanceof Texture ? first : first?.texture });
        this._autoUpdate = auto;
        this.textures = textures;
        this.animationSpeed = animationSpeed ?? 1;
        this.loop = loop ?? true;
        this.updateAnchor = updateAnchor ?? false;
        this.onComplete = onComplete;
        this.onFrameChange = onFrameChange;
        this.onLoop = onLoop;
        if (autoPlay) this.play();
    }

    static fromFrames(frames: string[]): AnimatedSprite {
        return new AnimatedSprite(frames.map((frame) => Texture.from(frame)));
    }

    static fromImages(images: TextureSourceLike[]): AnimatedSprite {
        return new AnimatedSprite(images.map((image) => Texture.from(image)));
    }

    get textures(): AnimatedSpriteFrames {
        return this._textures;
    }
    set textures(value: AnimatedSpriteFrames) {
        if (value[0] instanceof Texture) {
            this._textures = value as Texture[];
            this._durations = null;
        } else {
            this._textures = (value as FrameObject[]).map((frame) => frame.texture);
            this._durations = (value as FrameObject[]).map((frame) => frame.time);
        }
        this._shown = -1;
        this.gotoAndStop(0);
    }

    get totalFrames(): number {
        return this._textures.length;
    }
    get playing(): boolean {
        return this._playing;
    }

    get autoUpdate(): boolean {
        return this._autoUpdate;
    }
    set autoUpdate(value: boolean) {
        this._autoUpdate = value;
        this.connect(value && this._playing);
    }

    get currentFrame(): number {
        const count = this._textures.length;
        if (!count) return 0;
        const frame = Math.floor(this._time) % count;
        return frame < 0 ? frame + count : frame;
    }
    set currentFrame(value: number) {
        if (value < 0 || value > this.totalFrames - 1) {
            throw new Error(`[AnimatedSprite]: Invalid frame index value ${value}, expected to be between 0 and ${this.totalFrames}.`);
        }
        this._time = value;
        this.show();
    }

    private connect(on: boolean): void {
        if (on === this._connected) return;
        this._connected = on;
        if (on) Ticker.shared.add(this.update, this, UPDATE_PRIORITY.HIGH);
        else Ticker.shared.remove(this.update, this);
    }

    play(): void {
        this._playing = true;
        this.connect(this._autoUpdate);
    }

    stop(): void {
        this._playing = false;
        this.connect(false);
    }

    gotoAndStop(frame: number): void {
        this.stop();
        this.currentFrame = frame;
    }

    gotoAndPlay(frame: number): void {
        this.currentFrame = frame;
        this.play();
    }

    /** Moves the animation on; called every frame while it plays. */
    update(ticker: Ticker): void {
        if (!this._playing) return;
        const before = this.currentFrame;
        const elapsed = this.animationSpeed * ticker.deltaTime;

        if (this._durations) {
            // Milliseconds into the current frame, then on through as many as fit.
            const sign = Math.sign(elapsed) || 1;
            let left = (this._time % 1) * this._durations[before]! + (elapsed / 60) * 1000;
            while (left < 0) {
                this._time--;
                left += this._durations[this.currentFrame]!;
            }
            this._time = Math.floor(this._time);
            while (left >= this._durations[this.currentFrame]!) {
                left -= this._durations[this.currentFrame]! * sign;
                this._time += sign;
            }
            this._time += left / this._durations[this.currentFrame]!;
        } else {
            this._time += elapsed;
        }

        if (this._time < 0 && !this.loop) {
            this.gotoAndStop(0);
            this.onComplete?.();
        } else if (this._time >= this.totalFrames && !this.loop) {
            this.gotoAndStop(this.totalFrames - 1);
            this.onComplete?.();
        } else if (before !== this.currentFrame) {
            const wrapped = elapsed > 0 ? this.currentFrame < before : this.currentFrame > before;
            if (this.loop && wrapped) this.onLoop?.();
            this.show();
        }
    }

    private show(): void {
        const frame = this.currentFrame;
        if (frame === this._shown) return;
        this._shown = frame;
        const texture = this._textures[frame];
        if (!texture) return;
        this.texture = texture;
        if (this.updateAnchor && texture.defaultAnchor) this.anchor = texture.defaultAnchor;
        this.onFrameChange?.(frame);
    }

    override destroy(options: DestroyOptions = false): void {
        this.stop();
        super.destroy(options);
        this.onComplete = this.onFrameChange = this.onLoop = undefined;
    }
}
