import type { EngineModule } from '../engine/module.js';
import type { Texture } from '../textures/Texture.js';
import type { TextureSource } from '../textures/TextureSource.js';

// Where containers keep what the engine draws them with: columns in the engine's own
// memory, a row for each container. Moving one is writing a number there, and the
// engine reads it as it is. Until an engine is running the columns are in a buffer of
// their own, and move over when it starts.
//
// Keep the layout in step with Scene2DColumns in scene_2d.hpp.

export const PLACE = 8;
export const X = 0;
export const Y = 1;
export const SCALE_X = 2;
export const SCALE_Y = 3;
export const ROTATION = 4;
export const PIVOT_X = 5;
export const PIVOT_Y = 6;
export const ALPHA = 7;

export const EXTRA = 8;
export const SKEW_X = 0;
export const SKEW_Y = 1;
export const ORIGIN_X = 2;
export const ORIGIN_Y = 3;
export const ANCHOR_X = 4;
export const ANCHOR_Y = 5;

const LOOK = 4;
const TINT = 0;
const BITS = 1;
const FRAME = 2;
const GEOMETRY = 3;

export const IS_HIDDEN = 1 << 0;
export const IS_GROUP = 1 << 1;
export const ROUNDS_PIXELS = 1 << 2;
const HAS_EXTRA = 1 << 3;
const SHOWS_FRAME = 1 << 4;
const SHOWS_GEOMETRY = 1 << 5;
const IS_STALE = 1 << 6;
const BLEND_SHIFT = 8;
const BLEND_INHERITED = 255;

// state
const IS_QUEUED = 1;
const HAS_MOVED = 2;
const TOUCHED = IS_QUEUED | HAS_MOVED;

const FRAME_WORDS = 16;
const FRAME_SLOT = 14;
export const NO_SLOT = 0xffffffff;

export let place: Float64Array;
export let extra: Float64Array;
let look: Uint32Array;
let state: Uint8Array;
/** How many, and then the nodes that were written to since the engine looked. */
let changed: Uint32Array;
let frames: Float32Array;
let frameSlots: Uint32Array;
let textures: Uint32Array;

// ── Memory ────────────────────────────────────────────────────────────────

/** Somewhere the columns can be: an engine, or memory of their own. */
interface Home {
    engine: EngineModule | null;
    buffers: ArrayBufferLike[];
    at: number[];
}
const enum Table {
    Nodes,
    Frames,
    Textures,
}
const capacity = [1024, 256, 256];
const bytesPerRow = [PLACE * 8 + EXTRA * 8 + LOOK * 4 + 4 + 1, FRAME_WORDS * 4, 4];
const home: Home = { engine: null, buffers: [], at: [] };

function bytesOf(table: Table, rows = capacity[table]!): number {
    return rows * bytesPerRow[table]! + 8;
}

function allocate(engine: EngineModule | null, bytes: number): { buffer: ArrayBufferLike; at: number } {
    if (!engine) return { buffer: new ArrayBuffer(bytes), at: 0 };
    const at = engine._malloc(bytes);
    if (!at) throw new Error('The engine is out of memory');
    const { buffer } = engine.HEAPU8;
    new Uint8Array(buffer, at, bytes).fill(0);
    return { buffer, at };
}

function view(table: Table): void {
    const buffer = home.engine ? home.engine.HEAPU8.buffer : home.buffers[table]!;
    let at = home.at[table]!;
    const n = capacity[table]!;
    if (table === Table.Nodes) {
        place = new Float64Array(buffer, at, n * PLACE);
        at += place.byteLength;
        extra = new Float64Array(buffer, at, n * EXTRA);
        at += extra.byteLength;
        look = new Uint32Array(buffer, at, n * LOOK);
        at += look.byteLength;
        changed = new Uint32Array(buffer, at, n + 1);
        at += changed.byteLength;
        state = new Uint8Array(buffer, at, n);
    } else if (table === Table.Frames) {
        frames = new Float32Array(buffer, at, n * FRAME_WORDS);
        frameSlots = new Uint32Array(buffer, at, n * FRAME_WORDS);
    } else {
        textures = new Uint32Array(buffer, at, n);
    }
}

function columns(table: Table): (Float64Array | Float32Array | Uint32Array | Uint8Array)[] {
    if (table === Table.Nodes) return [place, extra, look, changed, state];
    return [table === Table.Frames ? frameSlots : textures];
}

/** Puts a table in other memory, with room for `rows`. */
function move(table: Table, rows: number, { buffer, at }: { buffer: ArrayBufferLike; at: number }): void {
    const old = columns(table);
    capacity[table] = rows;
    home.buffers[table] = buffer;
    home.at[table] = at;
    view(table);
    columns(table).forEach((column, i) => column.set(old[i] as Uint8Array));
}

function grow(table: Table): void {
    const { engine } = home;
    const from = home.at[table]!;
    const rows = capacity[table]! * 2;
    // This may move the engine's memory, and the views on it with that (columnsMoved).
    move(table, rows, allocate(engine, bytesOf(table, rows)));
    if (!engine) return;
    engine._free(from);
    tell(engine, pointers());
}

function pointers(): number[] {
    return [place, extra, look, state, changed, frames, textures].map((column) => column.byteOffset);
}

function tell(engine: EngineModule, at: number[]): void {
    engine.setSceneColumns(at, capacity[Table.Nodes]!);
}

const allTables = [Table.Nodes, Table.Frames, Table.Textures];
for (const table of allTables) {
    home.buffers[table] = allocate(null, bytesOf(table)).buffer;
    home.at[table] = 0;
    view(table);
}

/** The engine whose memory the columns are in. */
export function columnsHome(): EngineModule | null {
    return home.engine;
}

/** Moves the columns to an engine, or out of one that goes. */
export function moveColumns(engine: EngineModule | null): void {
    const from = home.engine;
    const old = home.at.slice();
    const rooms = allTables.map((table) => allocate(engine, bytesOf(table)));
    home.engine = engine;
    for (const table of allTables) {
        move(table, capacity[table]!, rooms[table]!);
        from?._free(old[table]!);
    }
    // Nothing of the scene is known there yet, and neither are the triangles in it.
    for (let id = 1; id < nextNode; id++) {
        if (look[id * LOOK + BITS]! & SHOWS_GEOMETRY) look[id * LOOK + BITS]! |= IS_STALE;
    }
    for (const id of released.splice(0)) freeNodes.push(id);
    if (engine) tell(engine, pointers());
}

/** The engine's memory has grown, and is another buffer now. */
export function columnsMoved(engine: EngineModule): void {
    if (engine !== home.engine) return;
    for (const table of allTables) view(table);
}

/** For an engine whose memory the columns are not in: copies them there. Returns how to free them. */
export function copyColumns(engine: EngineModule): { textures: number; free(): void } {
    const tables = allTables.map((table) => {
        const at = engine._malloc(bytesOf(table));
        if (!at) throw new Error('The engine is out of memory');
        return at;
    });
    const at = pointers().map((pointer, i) => {
        const table = i < 5 ? Table.Nodes : i === 5 ? Table.Frames : Table.Textures;
        const start = [place, frames, textures][table]!.byteOffset;
        return tables[table]! + pointer - start;
    });
    for (const table of [Table.Nodes, Table.Frames]) {
        const { buffer, byteOffset } = [place, frames][table]!;
        engine.HEAPU8.set(new Uint8Array(buffer, byteOffset, bytesOf(table)), tables[table]!);
    }
    // What has changed is for the other engine to hear; this one is told of everything.
    engine.HEAPU32[at[4]! >>> 2] = 0;
    tell(engine, at);
    return { textures: at[6]!, free: () => tables.forEach((pointer) => engine._free(pointer)) };
}

// ── Nodes ─────────────────────────────────────────────────────────────────

/** Node 0 is nobody's: what destroyed containers still write goes there. */
let nextNode = 1;
const freeNodes: number[] = [];
/** Given up, but perhaps still known to the engine. */
const released: number[] = [];
// Counts how often a number was given out, to tell its holders apart.
const generations: number[] = [];

const collected = new FinalizationRegistry<number>((holder) => {
    const id = holder % 2 ** 32;
    if (generations[id] === (holder - id) / 2 ** 32) freeNode(id);
});

/** A row for a container. It comes back by itself once that is collected. */
export function takeNode(holder: object): number {
    const id = freeNodes.pop() ?? nextNode++;
    if (id === capacity[Table.Nodes]) grow(Table.Nodes);
    const generation = (generations[id] = (generations[id] ?? 0) + 1);
    place.fill(0, id * PLACE, (id + 1) * PLACE);
    place[id * PLACE + SCALE_X] = place[id * PLACE + SCALE_Y] = place[id * PLACE + ALPHA] = 1;
    extra.fill(0, id * EXTRA, (id + 1) * EXTRA);
    look[id * LOOK + TINT] = 0xffffff;
    look[id * LOOK + BITS] = BLEND_INHERITED << BLEND_SHIFT;
    touch(id);
    collected.register(holder, id + generation * 2 ** 32);
    return id;
}

export function freeNode(id: number): void {
    if (!id) return;
    generations[id]!++;
    look[id * LOOK + BITS] = IS_HIDDEN;
    (home.engine ? released : freeNodes).push(id);
}

/** Says that a row was written to. */
export function touch(id: number): void {
    const now = state[id]!;
    if ((now & TOUCHED) === TOUCHED) return;
    if (!(now & IS_QUEUED)) changed[++changed[0]!] = id;
    state[id] = now | TOUCHED;
}

/** Whether the row was written to since the last time this was asked. */
export function takeMoved(id: number): boolean {
    if (!(state[id]! & HAS_MOVED)) return false;
    state[id]! &= ~HAS_MOVED;
    return true;
}

export function setExtra(id: number, field: number, value: number): void {
    extra[id * EXTRA + field] = value;
    look[id * LOOK + BITS]! |= HAS_EXTRA;
    touch(id);
}

export function setTint(id: number, tint: number): void {
    look[id * LOOK + TINT] = tint;
    touch(id);
}

export function setBit(id: number, bit: number, on: boolean): void {
    const at = id * LOOK + BITS;
    const bits = on ? look[at]! | bit : look[at]! & ~bit;
    if (bits >>> 0 === look[at]) return;
    look[at] = bits;
    touch(id);
}

/** An engine BlendMode, or null for that of the parent. */
export function setBlend(id: number, blend: number | null): void {
    const at = id * LOOK + BITS;
    look[at] = (look[at]! & 0xff) | ((blend ?? BLEND_INHERITED) << BLEND_SHIFT);
    touch(id);
}

/** What the node shows is not what its row says any more; the view is asked when it is drawn. */
export function setStale(id: number): void {
    setBit(id, IS_STALE, true);
}
/** For an engine that has none of the triangles yet. */
export function needsDescription(id: number): boolean {
    return (look[id * LOOK + BITS]! & (IS_STALE | SHOWS_GEOMETRY)) !== 0;
}

function show(id: number, bits: number): void {
    const at = id * LOOK + BITS;
    look[at] = (look[at]! & ~(SHOWS_FRAME | SHOWS_GEOMETRY | IS_STALE)) | bits;
    touch(id);
}
export function showNothing(id: number): void {
    show(id, 0);
}
export function showTexture(id: number, texture: Texture): void {
    look[id * LOOK + FRAME] = frameOf(texture);
    show(id, SHOWS_FRAME);
}
export function showGeometry(id: number, geometry: number): void {
    look[id * LOOK + GEOMETRY] = geometry;
    show(id, SHOWS_GEOMETRY);
}

// ── Frames: the parts of textures that nodes show ─────────────────────────

let nextFrame = 1;
const freeFrames: number[] = [];
const collectedFrames = new FinalizationRegistry<number>((id) => freeFrames.push(id));
const changedFrames = new Set<number>();

/** The row of a texture. It is its own until it is collected, so nothing that shows it is mixed up. */
function frameOf(texture: Texture): number {
    if (texture._frame) return texture._frame;
    const id = freeFrames.pop() ?? nextFrame++;
    if (id === capacity[Table.Frames]) grow(Table.Frames);
    texture._frame = id;
    collectedFrames.register(texture, id, texture);
    writeFrame(texture);
    return id;
}

/** For a texture that only its owner shows, and that is thrown away. */
export function freeFrame(texture: Texture): void {
    if (!texture._frame) return;
    collectedFrames.unregister(texture);
    freeFrames.push(texture._frame);
    texture._frame = 0;
}

export function writeFrame({ _frame: id, trim, orig, uvs, source }: Texture): void {
    if (!id) return;
    const at = id * FRAME_WORDS;
    const box = trim ?? orig;
    const x = trim ? box.x : 0;
    const y = trim ? box.y : 0;
    frames[at] = x;
    frames[at + 1] = y;
    frames[at + 2] = x + box.width;
    frames[at + 3] = y + box.height;
    frames[at + 4] = orig.width;
    frames[at + 5] = orig.height;
    frames[at + 6] = uvs.x0;
    frames[at + 7] = uvs.y0;
    frames[at + 8] = uvs.x1;
    frames[at + 9] = uvs.y1;
    frames[at + 10] = uvs.x2;
    frames[at + 11] = uvs.y2;
    frames[at + 12] = uvs.x3;
    frames[at + 13] = uvs.y3;
    frameSlots[at + FRAME_SLOT] = slotOf(source);
    changedFrames.add(id);
}

// ── Slots: where the engine finds its texture for a source ────────────────

let nextSlot = 0;
const freeSlots: number[] = [];
const sources: (WeakRef<TextureSource> | undefined)[] = [];
const collectedSlots = new FinalizationRegistry<number>((slot) => {
    sources[slot] = undefined;
    freeSlots.push(slot);
});

export function slotOf(source: TextureSource | null): number {
    if (!source) return NO_SLOT;
    if (source._slot !== NO_SLOT) return source._slot;
    const slot = freeSlots.pop() ?? nextSlot++;
    if (slot === capacity[Table.Textures]) grow(Table.Textures);
    source._slot = slot;
    sources[slot] = new WeakRef(source);
    collectedSlots.register(source, slot, source);
    return slot;
}

/** As freeFrame, for the source of such a texture. */
export function freeSlot(source: TextureSource): void {
    if (source._slot === NO_SLOT) return;
    collectedSlots.unregister(source);
    sources[source._slot] = undefined;
    freeSlots.push(source._slot);
    source._slot = NO_SLOT;
}

export function sourceIn(slot: number): TextureSource | undefined {
    return sources[slot]?.deref();
}

/** What the engine has for a slot: a texture and whether to show it in hard squares. Returns whether that is new. */
export function setSlotTexture(slot: number, texture: number, nearest: boolean): boolean {
    const value = (nearest ? texture | (1 << 31) : texture) >>> 0;
    if (textures[slot] === value) return false;
    textures[slot] = value;
    return true;
}

/** Whether anything was written since the engine looked. */
export function hasChanges(): boolean {
    return changed[0]! > 0 || changedFrames.size > 0;
}

/** Tells the engine what it cannot see in the columns. */
export function flushColumns(engine: EngineModule): void {
    if (released.length) {
        for (const id of released.splice(0)) {
            engine.releaseSceneNode(id);
            freeNodes.push(id);
        }
    }
    if (changedFrames.size) {
        for (const id of changedFrames) engine.sceneFrameChanged(id);
        changedFrames.clear();
    }
}
