import { atmospheric } from '@atmospheric/js/vite';
import { defineConfig } from 'vite';

// With `aliasPixi: true` a game written for PixiJS runs on the engine unchanged:
// every `import … from 'pixi.js'` then means @atmospheric/js.
export default defineConfig({
    base: './',
    plugins: [atmospheric()],
});
