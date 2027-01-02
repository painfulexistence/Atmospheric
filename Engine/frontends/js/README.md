# @atmospheric/js

The engine as a JavaScript library. The 2D side has the API of [PixiJS 8](https://pixijs.com): `Application`,
`Container`, `Sprite`, `Graphics`, `Text`, `Mesh`, filters, shaders, `RenderTexture`, `Assets`, `Ticker`, pointer events. What PixiJS does not have comes
on top: a 3D world behind the stage, physics, sound and keyboard input.

It is to JavaScript what `frontends/lua` is to Lua: a layer that hands the engine's own objects to the language. The
browser runs your code; the engine, compiled to WebAssembly, does the drawing, the physics and the sound.

```js
import { Application, Assets, Sprite } from '@atmospheric/js';

const app = new Application();
await app.init({ resizeTo: window });
document.body.append(app.canvas);

// As in PixiJS …
const bunny = new Sprite({ texture: await Assets.load('bunny.png'), anchor: 0.5, x: 100, y: 100 });
app.stage.addChild(bunny);

// … and a world behind it.
const { world } = app;
world.spawn({ position: [0, 2, 6] }).addCamera({ lookAt: [0, 0, 0] });
world.spawn().addLight({ type: 'directional', direction: [-1, -2, -1], intensity: 2 });
const crate = world.spawn({ position: [0, 3, 0] }).addMesh(world.createBox()).addRigidbody({ mass: 1 });

app.ticker.add(() => {
    bunny.rotation += 0.01;
    if (app.input.isKeyPressed('Space')) crate.velocity = [0, 5, 0];
});
```

`Examples/JavaScript` is a small game made with it.

## Building

```bash
./scripts/buildJs.sh
```

With an emsdk active, this compiles the four engine modules into `engine/` and the TypeScript into `dist/`; the folder
is then a complete npm package. `./scripts/buildJs.sh webgl webgl-threads` builds only those.

## With Vite

```js
import { atmospheric } from '@atmospheric/js/vite';

export default { plugins: [atmospheric()] };
```

The plugin serves the engine modules, copies them into the production build and sends the headers for threads from the
development server.

`atmospheric({ aliasPixi: true })` runs a game that was written for PixiJS: every `import … from 'pixi.js'`, in the
game and in the libraries it uses, then means this package. No source file has to change.

Without Vite, put `engine/` somewhere on the site and say where: `app.init({ engineUrl: '/engine/' })`.

## Threads

The engine runs on several threads, as it does natively. Browsers allow that only on pages sent with these headers:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

On a page without them, `init` loads a module that does the same work on one thread. Nothing else differs, so a game
also runs on hosts that cannot set headers.

## WebGL and WebGPU

`app.init({ preference: 'webgpu' })` uses WebGPU where the browser has it; otherwise WebGL 2 is used.

## Filters, shaders and textures to draw into

They work as in PixiJS, with the same names for what a shader is given (`uTexture`, `uInputSize`, `uOutputFrame`,
`uTransformMatrix`, …), so that shaders written for it run unchanged: GLSL with WebGL, WGSL with WebGPU. A shader that
should run on both brings both.

```js
import { BlurFilter, Filter, RenderTexture } from '@atmospheric/js';

bunny.filters = [new BlurFilter({ strength: 4 }), Filter.from({ gl: { vertex, fragment }, gpu, resources })];

const picture = RenderTexture.create({ width: 200, height: 100 });
app.renderer.render({ container: scene, target: picture });
const crate = world.createMaterial({ map: picture }); // on the stage or in the world
```

`BlurFilter`, `ColorMatrixFilter`, `DisplacementFilter`, `NoiseFilter` and `AlphaFilter` are included. They run over the
stage; effects over the world are `world.setPostProcess`.

- **What is behind**: a filter with `blendRequired: true` gets it as `uBackTexture`, the 3D world included.
- **Blend modes**: all of PixiJS's, from `add` to `vivid-light`. Those of `pixi.js/advanced-blend-modes` need no import
  here, and no `useBackBuffer`. Each view that uses one copies what is behind it, so blend a container as a whole with a
  `BlendModeFilter` when it has many.
- **Values in buffers**: uniform blocks in GLSL (`new UniformGroup(…, { ubo: true })`, `Buffer`, `BufferResource`),
  storage buffers that are read in WGSL, and `BindGroup`s.
- **Depth**: `mesh.state` has `depthTest`, `depthMask`, `culling`, `cullMode`, `clockwiseFrontFace` and `polygonOffset`,
  on the canvas, in filters and in textures. The stage has a depth of its own, apart from the world's.
- **Smooth edges**: `antialias` of a filter and of a `RenderTexture`, four samples for each pixel.

## Speed

The stage lives in the engine's memory, so nothing walks through it again in every frame: the engine looks only at what
was changed, and keeps drawings on the graphics card. With everything on the move WebGL takes the page about 40 to 70 %
of the time that PixiJS needs; WebGPU takes less for most things, and about as much when there are many textures or when
many views come and go. `test/browser/speed.test.ts` measures both.

The 3D world works the same way: 10,000 moving boxes take about as long as 10,000 moving sprites. Entities that share a
mesh and a material are drawn together, so create each once and use it for all.

- **When nothing has changed**, the ticker does not draw at all. So read the canvas only right after `app.render()`, or
  set `app.renderer.skipsSameFrames = false`. With an `app.world`, every frame is drawn.
- **`onRender`** of a container is a call into JavaScript for each one, as in PixiJS.

## What PixiJS does not have

| | |
| --- | --- |
| `app.world` | `spawn`, `createBox`, `createSphere`, `createPlane`, `createCapsule`, `createMaterial`, `loadGLTF`, `setSky`, `setPostProcess`, `setGravity` |
| from the stage to the world and back | `world.pick(event.global)`, `world.pointAt(point, distance)`, `world.toStage(position)`, `world.raycast(from, to)` |
| an entity | `position`, `rotation`, `scale`, `velocity`, `parent`, `addMesh`, `addLight`, `addCamera`, `addRigidbody`, `onCollide`, `lookAt`, `destroy` |
| `app.audio` | `loadSound`, `loadMusic`, `stopAll`; sounds with a pitch that varies, music that fades out |
| `app.input` | `isKeyDown`, `isKeyPressed`, `isKeyReleased`, `axis`, with the names of `KeyboardEvent.code` |

The world is y up, in metres; the camera looks along −z; angles are in radians, a camera's `fov` in degrees.

## What is missing from PixiJS

These warn in the console once, throw an error that says so, or are not exported at all:

- **Styles for tags** in a text.
- **Storage that a shader writes to**, and compute shaders.

In `app.world`, **point lights** shine with WebGL only. WebGPU has the directional light and its shadows.

One page can run one application per loaded module; `destroy` it before you start the next.

## Tests

```bash
npm test
```

compares maths, containers, drawings, ticker and spritesheets with PixiJS, in Node.

```bash
npm run test:browser
```

needs the modules and a Chromium (`npx playwright install chromium`, or `CHROMIUM_PATH`). It draws the same scenes with
PixiJS and with every module that is there and compares the pictures and the time they take, then tries pointer, keys, physics, sound,
resizing, reading pictures back and the Vite plugin. The pictures are left in `test/browser/out/`.

## Inside

| | |
| --- | --- |
| `bindings/` | The engine's classes for JavaScript (embind), file by file like `frontends/lua/bindings` |
| `js_application.*` | An `Application` that the browser's loop drives |
| `src/scene/nodes.ts` | Where containers keep their numbers: in columns in the engine's memory. `sprite.x = 5` writes one number there, and that it changed |
| `Scene2D` in the engine | Works out what of it has to be placed, written and sent again, and draws whole branches of the stage at once |
| `stage_drawable.*` | Draws the stage from a short list that `src/renderer/DisplayList.ts` writes: branches, and between them the filters, masks and shaders |
| `CanvasShaders` in the engine | Compiles the shaders of the stage and draws with them, on both backends |
| `src/` | The TypeScript side |
