// Knock Them Down: throw balls at a wall of crates.
//
// The crates, the balls and the light belong to the engine's 3D world; the panel,
// the button and the points that pop up are a PixiJS-style stage drawn over it.
import { Application, BlurFilter, Container, Filter, Graphics, Text } from '@atmospheric/js';
import shineFragment from './shine.frag?raw';
import shineVertex from './shine.vert?raw';
import shineWgsl from './shine.wgsl?raw';

const app = new Application();
await app.init({
    resizeTo: window,
    resolution: Math.min(window.devicePixelRatio, 2),
    autoDensity: true,
    antialias: true,
});
document.body.append(app.canvas);
window.app = app; // to play with from the console
const { world, audio, input, stage, ticker } = app;

// ── The world ───────────────────────────────────────────────────────────────

world.setSky({ top: 0x6fa8dc, horizon: 0xf6d5a8 });
world.setGravity([0, -14, 0]);
world.setPostProcess({ exposure: 1.6 });

const camera = world.spawn({ name: 'camera' }).addCamera({ fov: 50 });
world.spawn({ name: 'sun' }).addLight({
    type: 'directional',
    direction: [-0.5, -1, -0.45],
    color: 0xfff1d6,
    ambient: 0x8090a8,
    intensity: 2.2,
    castShadow: true,
    shadowDistance: 12,
});

const box = world.createBox();
const sphere = world.createSphere(0.35);
const ground = world.createMaterial({ color: 0x6b8f71 });
const ballMaterial = world.createMaterial({ color: 0x22313f, roughness: 0.35, metallic: 0.2 });
// What the crates look like is drawn once, like anything on the stage, and then is a texture.
const planks = new Graphics().rect(0, 0, 128, 128).fill(0xffffff);
for (let x = 0; x < 128; x += 32) planks.rect(x + 2, 0, 28, 128).fill(0xe2d3bd);
planks.rect(6, 6, 116, 116).stroke({ width: 12, color: 0xc9b190 });
planks.moveTo(14, 114).lineTo(114, 14).stroke({ width: 14, color: 0xc9b190 });
const wood = app.renderer.generateTexture({ target: planks, resolution: 2 });
const crateMaterials = [0xe4572e, 0xf3a712, 0xa8c686, 0x669bbc].map((color) =>
    world.createMaterial({ color, map: wood }),
);

const PLATFORM = [9, 1, 5];
world
    .spawn({ name: 'platform', position: [0, -0.5, 0], scale: PLATFORM })
    .addMesh(box, ground)
    .addRigidbody({ mass: 0, size: PLATFORM, friction: 0.9 });

let crates = [];
let balls = [];

function build() {
    for (const entity of [...crates, ...balls]) entity.destroy();
    balls = [];
    crates = [];
    for (let row = 0; row < 5; row++) {
        for (let column = 0; column < 6 - row; column++) {
            const crate = world
                .spawn({ name: 'crate', position: [column - (5 - row) / 2, row + 0.5, 0], scale: 0.96 })
                .addMesh(box, crateMaterials[row % crateMaterials.length])
                .addRigidbody({ size: [0.96, 0.96, 0.96], mass: 0.6, friction: 0.7 });
            crates.push(crate);
        }
    }
    total = crates.length;
    thrown = 0;
}

// ── Sound: a thud made here, so that the example needs no files ──────────────

function thud() {
    const rate = 22050;
    const count = rate * 0.18;
    const data = new DataView(new ArrayBuffer(44 + count * 2));
    const word = (at, text) => [...text].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
    word(0, 'RIFF');
    data.setUint32(4, 36 + count * 2, true);
    word(8, 'WAVEfmt ');
    [16, 0x00010001, rate, rate * 2, 0x00100002].forEach((value, i) => data.setUint32(16 + i * 4, value, true));
    word(36, 'data');
    data.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) {
        const t = i / rate;
        const wave = Math.sin(2 * Math.PI * (150 - 400 * t) * t) + (Math.random() - 0.5) * 0.5;
        data.setInt16(44 + i * 2, wave * Math.exp(-t * 28) * 20000, true);
    }
    return URL.createObjectURL(new Blob([data], { type: 'audio/wav' }));
}
const hit = await audio.loadSound(thud());

// ── The stage ───────────────────────────────────────────────────────────────

let total = 0;
let thrown = 0;
let angle = 0.35;

const hud = new Container();
const panel = new Graphics().roundRect(0, 0, 220, 92, 14).fill({ color: 0x10181f, alpha: 0.75 });
const score = new Text({ text: '', style: { fontSize: 30, fontWeight: 'bold', fill: 0xffffff } });
const detail = new Text({ text: '', style: { fontSize: 14, fill: 0xb8c4ce } });
score.position.set(18, 14);
detail.position.set(18, 56);
const shadow = new Graphics().roundRect(0, 4, 220, 92, 14).fill({ color: 0x10181f, alpha: 0.35 });
const blur = new BlurFilter({ strength: 8 });
blur.padding = 32; // room to fade out in
shadow.filters = blur;
hud.addChild(shadow, panel, score, detail);
hud.position.set(16, 16);

// A shader of our own: the panel is frosted glass, and a light runs over it when a crate falls.
const shine = Filter.from({
    gl: { vertex: shineVertex, fragment: shineFragment },
    gpu: {
        vertex: { source: shineWgsl, entryPoint: 'vertexMain' },
        fragment: { source: shineWgsl, entryPoint: 'fragmentMain' },
    },
    resources: { shine: { uPlace: { value: 2, type: 'f32' } } },
    resolution: 'inherit',
    antialias: 'inherit',
    blendRequired: true, // the shader reads what is behind
    padding: 8, // and a little around it
});
panel.filters = shine;

const button = new Container({ eventMode: 'static', cursor: 'pointer' });
const face = new Graphics().roundRect(0, 0, 120, 44, 22).fill(0xe4572e);
const label = new Text({ text: 'Again', style: { fontSize: 18, fontWeight: 'bold', fill: 0xffffff }, anchor: 0.5 });
label.position.set(60, 22);
button.addChild(face, label);
button.on('pointerover', () => (face.tint = 0xffd9cc));
button.on('pointerout', () => (face.tint = 0xffffff));
button.on('pointertap', (event) => {
    event.stopPropagation();
    build();
});

const help = new Text({
    text: 'Click to throw · ← → to walk around',
    style: { fontSize: 14, fill: 0xffffff, dropShadow: { blur: 3, distance: 1, alpha: 0.7 } },
    anchor: { x: 0.5, y: 1 },
});
const popups = new Container();
stage.addChild(popups, hud, button, help);

function popUp(text, { x, y }) {
    const popup = new Text({
        text,
        style: { fontSize: 26, fontWeight: 'bold', fill: 0xffe66d, stroke: { color: 0x10181f, width: 5 } },
        anchor: 0.5,
    });
    popup.position.set(x, y);
    popups.addChild(popup);
}

// ── Playing ─────────────────────────────────────────────────────────────────

stage.eventMode = 'static';
stage.hitArea = { contains: () => true };
stage.on('pointertap', (event) => {
    const target = world.pick(event.global)?.point;
    const from = camera.position;
    // Nothing under the pointer: throw at the height of the wall anyway.
    const to = target ?? world.pointAt(event.global, 12);
    const reach = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const speed = 22;
    const ball = world
        .spawn({ name: 'ball', position: from })
        .addMesh(sphere, ballMaterial)
        .addRigidbody({ shape: 'sphere', radius: 0.35, mass: 2, restitution: 0.2 });
    const time = reach / speed;
    ball.rigidbody.linearVelocity = [
        (to[0] - from[0]) / time,
        (to[1] - from[1]) / time + (14 * time) / 2, // what gravity takes on the way
        (to[2] - from[2]) / time,
    ];
    ball.onCollide((other) => {
        if (other.name === 'crate') hit.play({ volume: 0.5, pitch: [0.8, 1.25] });
    });
    balls.push(ball);
    thrown++;
});

ticker.add(({ deltaMS }) => {
    const seconds = deltaMS / 1000;
    angle += input.axis('ArrowLeft', 'ArrowRight') * seconds * 1.2;
    camera.position = [Math.sin(angle) * 11, 4.5, Math.cos(angle) * 11];
    camera.lookAt([0, 1.8, 0]);

    for (const crate of crates.filter((crate) => crate.y < -2)) {
        const at = world.toStage(crate.position);
        if (at) popUp('+1', at);
        shine.resources.shine.uniforms.uPlace = -0.5;
        crate.destroy();
    }
    crates = crates.filter((crate) => !crate.destroyed);
    for (const ball of balls.filter((ball) => ball.y < -30)) ball.destroy();
    balls = balls.filter((ball) => !ball.destroyed);

    for (const popup of popups.children.slice()) {
        popup.y -= 60 * seconds;
        popup.alpha -= seconds;
        if (popup.alpha <= 0) popup.destroy();
    }

    const light = shine.resources.shine.uniforms;
    light.uPlace = Math.min(2, light.uPlace + seconds * 2.5);

    const { width, height } = app.screen;
    score.text = crates.length ? `${total - crates.length} / ${total}` : 'All down!';
    detail.text = `${thrown} ${thrown === 1 ? 'ball' : 'balls'} thrown`;
    button.position.set(width - 136, 16);
    help.position.set(width / 2, height - 16);
});

build();
