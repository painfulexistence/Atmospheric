import { type EngineModule, withBytes } from './module.js';

/** Where a file of the page goes in the engine's file system. Two addresses never share a place. */
function pathOf(url: string): string {
    const { host, pathname, search } = new URL(url, document.baseURI);
    return `web/${host}${decodeURIComponent(pathname)}${search ? `/${encodeURIComponent(search)}` : ''}`.replace(
        /[:?*"<>|]/g,
        '_',
    );
}

/** Fetches a file for the engine, which reads by path. Returns the path. */
export async function writeFile(engine: EngineModule, url: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
    const path = pathOf(url);
    const data = new Uint8Array(await response.arrayBuffer());
    withBytes(engine, data, (pointer) => engine.writeFile(path, pointer, data.byteLength));
    return path;
}

/** The same for a glTF, with the buffers and pictures it names. */
export async function writeGLTF(engine: EngineModule, url: string): Promise<string> {
    const path = await writeFile(engine, url);
    if (!/\.gltf(?:[?#]|$)/i.test(url)) return path;
    const json = await (await fetch(url)).json();
    const base = new URL(url, document.baseURI).href;
    const parts = [...(json.buffers ?? []), ...(json.images ?? [])] as { uri?: string }[];
    await Promise.all(
        parts
            .filter((part) => part.uri && !part.uri.startsWith('data:'))
            .map((part) => writeFile(engine, new URL(part.uri!, base).href)),
    );
    return path;
}
