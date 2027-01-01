// Draws one scene with PixiJS or with the engine, as the address says, and sets
// window.ready when it is on the canvas.
import { scenes } from './scenes.js';

const query = new URLSearchParams(location.search);
const PIXI = query.get('lib') === 'pixi' ? await import('pixi.js') : await import('../../dist/index.js');
const resolution = Number(query.get('resolution') ?? 1);

const app = new PIXI.Application();
await app.init({
    width: 480,
    height: 320,
    resolution,
    autoDensity: true,
    antialias: query.get('antialias') !== 'off',
    background: 0x1b2430,
    autoStart: false,
    preference: query.get('preference') ?? 'webgl',
    preserveDrawingBuffer: true,
    threads: query.get('threads') !== 'off',
    engineUrl: '/engine/',
});
document.body.append(app.canvas);
window.app = app;
window.PIXI = PIXI;
for (const [name, draw] of Object.entries(scenes)) {
    if (name !== query.get('scene')) continue;
    await draw(app.stage, PIXI, app);
    app.render();
}
window.ready = true;
