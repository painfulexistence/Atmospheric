const warned = new Set<string>();

/** Says once that something PixiJS has is not here, and what happens instead. */
export function warnOnce(message: string): void {
    if (warned.has(message)) return;
    warned.add(message);
    console.warn(`[atmospheric] ${message}`);
}

let nextUid = 0;
export function uid(): number {
    return nextUid++;
}
