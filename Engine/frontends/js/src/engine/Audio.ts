import type { EngineAudio, EngineModule } from './module.js';
import { writeFile } from './files.js';

/** A short sound, held in memory. */
export class Sound {
    constructor(
        private readonly audio: EngineAudio,
        private readonly id: number,
    ) {}

    play({ volume = 1, pitch }: { volume?: number; /** From and to: a little different each time. */ pitch?: [number, number] } = {}): void {
        if (pitch) this.audio.playSoundVariation(this.id, volume, pitch[0], pitch[1]);
        else this.audio.playSound(this.id, volume);
    }
    stop(): void {
        this.audio.stopSound(this.id);
    }
    set volume(value: number) {
        this.audio.setSoundVolume(this.id, value);
    }
    get playing(): boolean {
        return this.audio.isSoundPlaying(this.id);
    }
    destroy(): void {
        this.audio.unloadSound(this.id);
    }
}

/** A long piece, read while it plays. */
export class Music {
    constructor(
        private readonly audio: EngineAudio,
        private readonly id: number,
    ) {}

    play({ loop = true }: { loop?: boolean } = {}): void {
        this.audio.playMusic(this.id, loop);
    }
    /** `fade`: seconds to silence. */
    stop({ fade = 0 }: { fade?: number } = {}): void {
        if (fade > 0) this.audio.smoothStopMusic(this.id, fade);
        else this.audio.stopMusic(this.id);
    }
    set volume(value: number) {
        this.audio.setMusicVolume(this.id, value);
    }
    get playing(): boolean {
        return this.audio.isMusicPlaying(this.id);
    }
    destroy(): void {
        this.audio.unloadMusic(this.id);
    }
}

/** The engine's sound. A browser stays silent until the player has clicked or pressed a key. */
export class Audio {
    private readonly audio: EngineAudio;

    constructor(private readonly engine: EngineModule) {
        this.audio = engine.getAudio();
    }

    async loadSound(url: string): Promise<Sound> {
        return new Sound(this.audio, this.audio.loadSound(await writeFile(this.engine, url)));
    }

    async loadMusic(url: string): Promise<Music> {
        return new Music(this.audio, this.audio.loadMusic(await writeFile(this.engine, url)));
    }

    stopAll(): void {
        this.audio.stopAll();
    }
}
