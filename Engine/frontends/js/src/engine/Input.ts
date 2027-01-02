import type { EngineInput, EngineModule } from './module.js';

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const names: Record<string, string> = {
    Space: 'SPACE',
    Enter: 'ENTER',
    Escape: 'ESCAPE',
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
};
for (const letter of letters) names[`Key${letter}`] = letter;
for (let digit = 0; digit <= 9; digit++) names[`Digit${digit}`] = `NUM_${digit}`;

/** The keys the engine knows, by the names of `KeyboardEvent.code`. */
export type KeyCode =
    | 'Space'
    | 'Enter'
    | 'Escape'
    | 'ArrowUp'
    | 'ArrowDown'
    | 'ArrowLeft'
    | 'ArrowRight'
    | `Key${string}`
    | `Digit${number}`;

/** What is held down right now, for games that ask every frame instead of listening. */
export class Input {
    private readonly input: EngineInput;

    constructor(private readonly engine: EngineModule) {
        this.input = engine.getInput();
    }

    private key(code: KeyCode): unknown {
        const name = names[code];
        if (!name) throw new Error(`The engine does not watch the key ${code}`);
        return this.engine.Key[name];
    }

    isKeyDown(code: KeyCode): boolean {
        return this.input.isKeyDown(this.key(code));
    }
    /** True only in the frame the key went down. */
    isKeyPressed(code: KeyCode): boolean {
        return this.input.isKeyPressed(this.key(code));
    }
    /** True only in the frame the key was let go. */
    isKeyReleased(code: KeyCode): boolean {
        return this.input.isKeyReleased(this.key(code));
    }
    /** -1 to 1 from two keys, for walking and turning. */
    axis(negative: KeyCode, positive: KeyCode): number {
        return Number(this.isKeyDown(positive)) - Number(this.isKeyDown(negative));
    }
}
