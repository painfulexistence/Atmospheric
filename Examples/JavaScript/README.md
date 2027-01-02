# Knock Them Down

Throw balls at a wall of crates: a 3D world with physics, shadows and sound, under a PixiJS-style stage with the score,
a button and the points that pop up. Everything is in `main.js`, except for the shader of the panel, `shine.*`: it
blurs the world behind it like frosted glass, and lets a light run over when a crate falls. The picture on the crates is drawn with `Graphics` and made into a texture.

```bash
./scripts/buildJs.sh webgl webgl-threads
```

```bash
cd Examples/JavaScript && npm install && npm run dev
```
