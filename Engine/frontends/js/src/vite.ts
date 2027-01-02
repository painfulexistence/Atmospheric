import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AtmosphericPluginOptions {
    /** Let `import … from 'pixi.js'` mean this package, in the game and in the libraries it uses. */
    aliasPixi?: boolean;
    /** The folder of the engine builds, from the root of the site. */
    path?: string;
}

const engineFolder = fileURLToPath(new URL('../engine', import.meta.url));
const entry = fileURLToPath(new URL('./index.js', import.meta.url));
const blendModes = fileURLToPath(new URL('./advanced-blend-modes/index.js', import.meta.url));
// In engine/load.ts, whichever quotes other plugins have left it with.
const packageAddress = /new URL\((["'`])\.\.\/\.\.\/engine\/\1, here\)/;
const types: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm' };
const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
};

interface Response {
    setHeader(name: string, value: string | number): void;
}

/**
 * Serves the engine builds, copies them into the production build, and sends the
 * headers that allow threads while developing. On the real site they have to be
 * set on the server; without them the single-threaded build is used.
 */
export function atmospheric({ aliasPixi = false, path = 'atmospheric' }: AtmosphericPluginOptions = {}) {
    const folder = path.replace(/^\/|\/$/g, '');
    // Where the folder is for a page: absolute, or next to the page with a relative base.
    let at = `/${folder}/`;
    let outDir = '';
    let isBuild = false;

    const serve = (request: { url?: string }, response: Response, next: () => void): void => {
        const url = decodeURIComponent((request.url ?? '').split('?')[0]!);
        const file = url.startsWith(at) ? normalize(join(engineFolder, url.slice(at.length))) : '';
        if (!file.startsWith(engineFolder) || !existsSync(file) || !statSync(file).isFile()) {
            next();
            return;
        }
        for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
        response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
        response.setHeader('Content-Length', statSync(file).size);
        createReadStream(file).pipe(response as never);
    };

    return {
        name: 'atmospheric',
        enforce: 'pre' as const,
        config: () => ({
            resolve: {
                alias: aliasPixi
                    ? [
                          { find: /^pixi\.js$/, replacement: entry },
                          { find: /^pixi\.js\/advanced-blend-modes$/, replacement: blendModes },
                      ]
                    : [],
            },
            optimizeDeps: { exclude: ['@atmospheric/js'] },
            server: { headers },
            preview: { headers },
        }),
        configResolved(config: { base: string; root: string; command: string; build: { outDir: string } }): void {
            outDir = resolve(config.root, config.build.outDir);
            isBuild = config.command === 'build';
            // While developing, Vite serves a site with a relative base from the root.
            const isRelative = config.base === '' || config.base.startsWith('.');
            at = `${isRelative ? (isBuild ? './' : '/') : config.base}${folder}/`;
        },
        /** Tells the loader where the builds ended up. */
        transform(code: string, id: string): string | undefined {
            if (!/[\\/]engine[\\/]load\.js$/.test(id.split('?')[0]!) || !packageAddress.test(code)) return;
            return code.replace(packageAddress, `new URL('${at}', document.baseURI)`);
        },
        configureServer: (server: { middlewares: { use(handler: typeof serve): void } }) => {
            server.middlewares.use(serve);
        },
        writeBundle(): void {
            if (isBuild) cpSync(engineFolder, join(outDir, folder), { recursive: true });
        },
    };
}
