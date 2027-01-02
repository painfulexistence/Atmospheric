# Knock Them Down

Throw balls at a wall of crates: a 3D world with physics, shadows and sound, under a PixiJS-style stage with the score,
a button and the points that pop up. Everything is in `main.js`, except for the shader of the light that runs over the
panel, `shine.*`. The picture on the crates is drawn with `Graphics` and made into a texture.

```bash
./scripts/buildJs.sh webgl webgl-threads
```

```bash
cd Examples/JavaScript && npm install && npm run dev
```
