// Scenes drawn by both libraries and compared pixel by pixel.

/** A picture with a different colour in each corner, so that a turned one shows. */
export function picture(size = 64) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    const half = size / 2;
    ['#e4572e', '#f3a712', '#a8c686', '#669bbc'].forEach((color, i) => {
        c.fillStyle = color;
        c.fillRect((i % 2) * half, Math.floor(i / 2) * half, half, half);
    });
    c.fillStyle = 'rgba(255, 255, 255, 0.6)';
    c.beginPath();
    c.arc(half, half, size / 4, 0, Math.PI * 2);
    c.fill();
    c.clearRect(0, 0, size / 8, size / 8);
    return canvas;
}

const at = (object, x, y) => {
    object.position.set(x, y);
    return object;
};

const vertex = `in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vUV = aUV;
}`;
const wgslUniforms = `
struct GlobalUniforms {
    uProjectionMatrix: mat3x3<f32>,
    uWorldTransformMatrix: mat3x3<f32>,
    uWorldColorAlpha: vec4<f32>,
    uResolution: vec2<f32>,
}
struct LocalUniforms {
    uTransformMatrix: mat3x3<f32>,
    uColor: vec4<f32>,
    uRound: f32,
}
@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;
@group(1) @binding(0) var<uniform> localUniforms: LocalUniforms;
fn place(at: vec2<f32>) -> vec4<f32> {
    let mvp = globalUniforms.uProjectionMatrix * globalUniforms.uWorldTransformMatrix * localUniforms.uTransformMatrix;
    return vec4((mvp * vec3(at, 1.0)).xy, 0.0, 1.0);
}`;
const gpu = (source) => ({
    vertex: { source, entryPoint: 'vertexMain' },
    fragment: { source, entryPoint: 'fragmentMain' },
});

/** Stripes that bend, by numbers of several types, over what is there. */
const stripes = (PIXI) =>
    PIXI.Filter.from({
        gl: {
            fragment: `#version 300 es
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform highp vec4 uOutputFrame;
uniform float uWidth;
uniform vec3 uColors[2];
uniform int uCount;
void main() {
    vec2 at = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
    vec4 color = texture(uTexture, vTextureCoord);
    int band = int(mod((at.x + at.y) / uWidth, float(uCount)));
    finalColor = band == 0 ? color : vec4(uColors[band - 1], 1.0) * color.a;
}`,
            vertex: `in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
void main() {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}`,
        },
        gpu: gpu(`
struct GlobalFilterUniforms {
    uInputSize: vec4<f32>,
    uInputPixel: vec4<f32>,
    uInputClamp: vec4<f32>,
    uOutputFrame: vec4<f32>,
    uGlobalFrame: vec4<f32>,
    uOutputTexture: vec4<f32>,
}
struct StripeUniforms {
    uWidth: f32,
    uColors: array<vec3<f32>, 2>,
    uCount: i32,
}
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> stripes: StripeUniforms;
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vertexMain(@location(0) aPosition: vec2<f32>) -> VSOutput {
    var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
    position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
    return VSOutput(vec4(position, 0.0, 1.0), aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw));
}
@fragment fn fragmentMain(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let at = uv * gfu.uInputSize.xy + gfu.uOutputFrame.xy;
    let color = textureSample(uTexture, uSampler, uv);
    let sum = (at.x + at.y) / stripes.uWidth;
    let count = f32(stripes.uCount);
    let band = i32(sum - count * floor(sum / count));
    if (band == 0) { return color; }
    return vec4(stripes.uColors[band - 1], 1.0) * color.a;
}`),
        resources: {
            stripes: {
                uWidth: { value: 6, type: 'f32' },
                uColors: { value: new Float32Array([1, 0.3, 0.2, 0.2, 0.9, 0.5]), type: 'vec3<f32>', size: 2 },
                uCount: { value: 3, type: 'i32' },
            },
        },
    });

/** Scenes in which something looks at what is behind it. */
export const needsBackBuffer = ['behind', 'blendModes'];

/** A mesh shader that takes its depth from the corners, for solid things. */
const solid = (PIXI) =>
    PIXI.Shader.from({
        gl: {
            vertex: `in vec2 aPosition;
in float aDepth;
in vec3 aColor;
out vec3 vColor;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, aDepth, 1.0);
    vColor = aColor;
}`,
            fragment: `in vec3 vColor;
out vec4 finalColor;
void main() { finalColor = vec4(vColor, 1.0); }`,
        },
        gpu: gpu(`${wgslUniforms}
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) color: vec3<f32> }
@vertex fn vertexMain(
    @location(0) aPosition: vec2<f32>,
    @location(1) aDepth: f32,
    @location(2) aColor: vec3<f32>,
) -> VSOutput {
    return VSOutput(vec4(place(aPosition).xy, aDepth * 0.5 + 0.5, 1.0), aColor);
}
@fragment fn fragmentMain(@location(0) color: vec3<f32>) -> @location(0) vec4<f32> {
    return vec4(color, 1.0);
}`),
    });

/** A cube seen from a corner: its far sides come last, so without depth or culling they win. */
function cube({ Geometry }) {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const [x, y, z] = [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1];
        const [cos, sin] = [Math.cos(0.6), Math.sin(0.6)];
        const [x1, z1] = [x * cos - z * sin, x * sin + z * cos];
        const [y1, z2] = [y * cos - z1 * sin, y * sin + z1 * cos];
        return [x1 * 26, y1 * 26, z2 * 0.4];
    });
    // Seen from outside, all the same way round.
    const sides = [[0, 2, 3, 1], [0, 4, 6, 2], [0, 1, 5, 4], [7, 6, 4, 5], [7, 5, 1, 3], [7, 3, 2, 6]];
    const colors = [[1, 0.3, 0.3], [0.3, 1, 0.3], [0.3, 0.4, 1], [1, 1, 0.3], [0.3, 1, 1], [1, 0.4, 1]];
    const near = (side) => side.reduce((sum, i) => sum + corners[i][2], 0);
    const order = [0, 1, 2, 3, 4, 5].sort((a, b) => near(sides[a]) - near(sides[b]));
    const all = order.flatMap((i) => sides[i].flatMap((corner) => [...corners[corner], ...colors[i]]));
    const buffer = new Float32Array(all);
    const attribute = (format, offset) => ({ buffer, format, stride: 24, offset });
    return new Geometry({
        attributes: {
            aPosition: attribute('float32x2', 0),
            aDepth: attribute('float32', 8),
            aColor: attribute('float32x3', 12),
        },
        indexBuffer: new Uint32Array(order.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k))),
    });
}

export const scenes = {
    sprites(stage, { Sprite, Texture, Container, Rectangle }) {
        const texture = Texture.from(picture());
        stage.addChild(at(new Sprite(texture), 10, 10));
        const turned = at(new Sprite({ texture, anchor: 0.5, rotation: 0.6, scale: 1.3 }), 140, 60);
        const tinted = at(new Sprite({ texture, tint: 0xff8080, alpha: 0.5 }), 200, 10);
        const skewed = at(new Sprite({ texture, anchor: { x: 0, y: 1 } }), 290, 90);
        skewed.skew.set(0.4, 0.1);
        const mirrored = at(new Sprite(texture), 460, 10);
        mirrored.scale.x = -1;
        stage.addChild(turned, tinted, skewed, mirrored);

        const group = at(new Container({ alpha: 0.7, tint: 0x88aaff, rotation: -0.2 }), 40, 180);
        group.pivot.set(10, 20);
        for (let i = 0; i < 4; i++) {
            const part = new Texture({ source: texture.source, frame: new Rectangle((i % 2) * 32, (i >> 1) * 32, 32, 32) });
            group.addChild(at(new Sprite({ texture: part, tint: 0xffff88 }), i * 40, 0));
        }
        stage.addChild(group);

        const rotated = new Texture({
            source: texture.source,
            frame: new Rectangle(0, 0, 64, 32),
            orig: new Rectangle(0, 0, 32, 64),
            rotate: 2,
        });
        stage.addChild(at(new Sprite(rotated), 260, 160));
        const trimmed = new Texture({
            source: texture.source,
            frame: new Rectangle(16, 16, 32, 32),
            orig: new Rectangle(0, 0, 64, 64),
            trim: new Rectangle(20, 8, 32, 32),
        });
        stage.addChild(at(new Sprite({ texture: trimmed, width: 128, height: 96 }), 320, 160));
    },

    // What was drawn once already, and then changed in every way there is.
    changing(stage, PIXI, app) {
        const { Sprite, Texture, Container, Graphics, Text, TilingSprite, NineSliceSprite, AlphaFilter, GraphicsContext } = PIXI;
        const [a, b] = [Texture.from(picture(24)), Texture.from(picture(40))];
        const grid = at(new Container(), 20, 20);
        const sprites = Array.from({ length: 24 }, (_, i) => at(new Sprite(a), (i % 8) * 30, Math.floor(i / 8) * 30));
        grid.addChild(...sprites);
        const shared = new GraphicsContext().rect(0, 0, 20, 20).fill(0xff0000);
        const shapes = [0, 1, 2].map((i) => at(new Graphics(shared), 280 + i * 30, 20));
        const drawn = at(new Graphics().rect(0, 0, 60, 10).fill(0x00ff00), 280, 60);
        const label = at(new Text({ text: 'before', style: { fontSize: 24, fill: 0xffffff } }), 280, 90);
        const tiles = at(new TilingSprite({ texture: a, width: 80, height: 50 }), 20, 130);
        const frame = at(new NineSliceSprite({ texture: b, leftWidth: 8, rightWidth: 8, topHeight: 8, bottomHeight: 8 }), 120, 130);
        const layers = at(new Container({ sortableChildren: true }), 280, 130);
        const stack = [0, 1, 2].map((i) => at(new Graphics().rect(0, 0, 40, 40).fill([0xff8800, 0x0088ff, 0x88ff00][i]), i * 15, i * 15));
        layers.addChild(...stack);
        const hidden = at(new Container({ visible: false }), 20, 200);
        hidden.addChild(new Sprite(b));
        const masked = at(new Container(), 120, 200);
        masked.addChild(new Sprite(b), at(new Sprite(b), 30, 10));
        const mask = at(new Graphics().circle(30, 25, 22).fill(0xffffff), 120, 200);
        const filtered = at(new Sprite(b), 200, 200);
        stage.addChild(grid, ...shapes, drawn, label, tiles, frame, layers, hidden, masked, mask, filtered);
        masked.mask = mask;
        app.render();

        grid.rotation = 0.05;
        grid.scale.set(1.1, 0.9);
        sprites[0].x += 5;
        sprites[1].tint = 0xff8080;
        sprites[2].alpha = 0.4;
        sprites[3].texture = b;
        sprites[4].visible = false;
        sprites[5].anchor.set(0.5);
        sprites[6].skew.set(0.3, 0);
        sprites[7].blendMode = 'add';
        sprites[8].renderable = false;
        sprites[9].removeFromParent();
        sprites[10].destroy();
        grid.addChildAt(sprites[11], 0);
        sprites[12].addChild(at(new Sprite(b), 5, 5));
        sprites[13].width = 50;
        app.render();
        // The rows of the ones that went are taken again.
        for (let i = 0; i < 4; i++) grid.addChild(at(new Sprite({ texture: a, scale: 0.5 }), i * 20, 100));
        sprites[3].texture = a;
        sprites[4].visible = true;
        grid.swapChildren(sprites[14], sprites[15]);
        shared.circle(10, 10, 8).fill(0x0000ff);
        drawn.clear().poly([0, 0, 60, 0, 30, 25]).fill({ texture: b });
        label.text = 'after it';
        label.style.fill = 0xffcc00;
        tiles.tilePosition.x = 7;
        tiles.width = 90;
        frame.width = 90;
        frame.topHeight = 14;
        stack[0].zIndex = 2;
        hidden.visible = true;
        app.render();
        masked.mask = null;
        mask.x += 20;
        mask.tint = 0x8800ff;
        filtered.filters = [new AlphaFilter({ alpha: 0.5 })];
        stage.addChildAt(filtered, 2);
        const late = at(new Container(), 20, 260);
        late.addChild(at(new Graphics(shared), 0, 0), at(new Text({ text: 'new', style: { fontSize: 18, fill: 0xffffff } }), 30, 0));
        stage.addChild(late);
        app.render();
        filtered.filters = [];
        filtered.x += 10;
        stack[2].destroy();
        late.children[0].x = 80;
        stage.tint = 0xffeeee;
        stage.x = 3;
    },

    tiles(stage, { TilingSprite, NineSliceSprite, Texture }) {
        const texture = Texture.from(picture(32));
        stage.addChild(at(new TilingSprite({ texture, width: 150, height: 110 }), 10, 10));
        const moved = at(new TilingSprite({ texture, width: 150, height: 110, tint: 0xccffcc }), 170, 10);
        moved.tilePosition.set(13, -7);
        moved.tileScale.set(1.5, 0.75);
        const turned = at(new TilingSprite({ texture, width: 130, height: 110 }), 330, 10);
        turned.tileRotation = 0.5;
        stage.addChild(moved, turned);
        stage.addChild(
            at(
                new NineSliceSprite({
                    texture: Texture.from(picture(64)),
                    leftWidth: 16,
                    rightWidth: 16,
                    topHeight: 12,
                    bottomHeight: 20,
                    width: 200,
                    height: 120,
                }),
                10,
                150,
            ),
        );
    },

    shapes(stage, { Graphics }) {
        const g = new Graphics();
        g.rect(10, 10, 60, 40).fill(0xe4572e);
        g.roundRect(80, 10, 70, 40, 12).fill({ color: 0xf3a712, alpha: 0.6 }).stroke({ width: 3, color: 0xffffff });
        g.circle(190, 30, 22).fill('#a8c686').stroke({ width: 6, color: 0x335c67, alignment: 1 });
        g.ellipse(250, 30, 30, 16).stroke({ width: 4, color: 0x669bbc, alignment: 0 });
        g.star(320, 32, 5, 26, 11).fill('gold');
        g.regularPoly(380, 32, 24, 6).fill(0x9b5de5);
        g.poly([420, 10, 465, 20, 450, 55, 415, 45]).fill(0x00bbf9);
        g.rect(10, 70, 90, 70).fill(0x4d908e).circle(55, 105, 22).cut();
        g.moveTo(120, 75).lineTo(170, 135).lineTo(200, 75).lineTo(230, 135).stroke({ width: 10, color: 0xffcb77 });
        g.moveTo(250, 75)
            .lineTo(300, 135)
            .lineTo(330, 75)
            .stroke({ width: 12, color: 0x17c3b2, cap: 'round', join: 'round' });
        g.moveTo(350, 75).lineTo(390, 135).lineTo(420, 75).stroke({ width: 12, color: 0xfe6d73, cap: 'square', join: 'bevel' });
        g.moveTo(10, 200)
            .bezierCurveTo(60, 120, 90, 280, 150, 180)
            .quadraticCurveTo(200, 140, 220, 220)
            .stroke({ width: 5, color: 0xffffff });
        g.moveTo(300, 190).arc(300, 190, 36, 0.4, 5.2).closePath().fill(0xffe66d).stroke({ width: 2, color: 0x000000 });
        g.moveTo(360, 160).arcTo(440, 160, 440, 230, 30).lineTo(440, 230).stroke({ width: 6, color: 0xc77dff });
        stage.addChild(g);

        const turned = at(new Graphics({ rotation: 0.3, scale: 1.4, tint: 0xffdddd }), 60, 250);
        turned.rect(-20, -20, 40, 40).fill(0xffffff).stroke({ width: 4, color: 0x888888 });
        turned.filletRect(50, -20, 50, 40, 10).fill(0xaaffaa);
        turned.chamferRect(110, -20, 50, 40, 10).fill(0xaaaaff);
        stage.addChild(turned);
    },

    fills(stage, { Graphics, FillGradient, FillPattern, Texture, GraphicsPath }) {
        const g = new Graphics();
        const line = new FillGradient({
            type: 'linear',
            end: { x: 1, y: 1 },
            colorStops: [
                { offset: 0, color: 0xff0000 },
                { offset: 0.5, color: 0xffff00 },
                { offset: 1, color: 0x0000ff },
            ],
        });
        g.rect(10, 10, 130, 90).fill(line);
        const radial = new FillGradient({
            type: 'radial',
            colorStops: [
                { offset: 0, color: 'white' },
                { offset: 1, color: 0x6a4c93 },
            ],
        });
        g.circle(210, 55, 45).fill(radial);
        g.rect(270, 10, 90, 90).fill({ texture: Texture.from(picture()) });
        g.rect(370, 10, 100, 130).fill(new FillPattern(Texture.from(picture(32)), 'repeat'));
        g.rect(20, 120, 120, 60).stroke({ width: 12, fill: line });
        g.path(new GraphicsPath('M170 130 h80 v80 h-80 z m20 20 v40 h40 v-40 z', true)).fill(0x1982c4);
        g.path(new GraphicsPath('M280 200 c 0 -60 80 -60 80 0 s 80 60 80 0 a 20 20 0 0 1 20 20 l -180 20 Z')).fill(0x8ac926);
        stage.addChild(g);
    },

    text(stage, { Text }) {
        const say = (text, style, x, y, more) => {
            const t = at(new Text({ text, style, ...more }), x, y);
            stage.addChild(t);
            return t;
        };
        say('Hello, 世界 & ÉqÅ', { fontSize: 28, fill: 0xffffff }, 10, 8);
        say('bold italic', { fontSize: 24, fill: '#f3a712', fontWeight: 'bold', fontStyle: 'italic' }, 280, 10);
        say('Words that wrap at the width they are given, and a veryverylongone', {
            fontSize: 16, fill: 0xcccccc, wordWrap: true, wordWrapWidth: 150, lineHeight: 22,
        }, 10, 60);
        say('one\nsecond line\nthird', { fontSize: 18, fill: 0xa8c686, align: 'center', leading: 4 }, 190, 60);
        say('right\naligned text', { fontSize: 18, fill: 0x669bbc, align: 'right', letterSpacing: 3 }, 320, 60);
        say('Stroke', { fontSize: 44, fill: 0xffffff, stroke: { color: 0xe4572e, width: 6, join: 'round' } }, 10, 200);
        say('Shadow', {
            fontSize: 40, fill: 0xffe66d, dropShadow: { color: 0x000000, blur: 4, distance: 6, alpha: 0.8 }, padding: 8,
        }, 190, 200);
        say('anchored', { fontSize: 22, fill: 0xffffff, padding: 5 }, 420, 240, { anchor: 0.5, rotation: -0.3 });
        say('中文可以在字裡換行，不需要空格。', { fontSize: 16, fill: 0xffffff, wordWrap: true, wordWrapWidth: 120, breakWords: true }, 330, 130);
    },

    masks(stage, { Graphics, Sprite, Texture, Container }) {
        const texture = Texture.from(picture(128));
        const masked = (x, y, draw, inverse) => {
            const sprite = new Sprite(texture);
            const mask = new Graphics();
            draw(mask);
            mask.fill(0xffffff);
            const holder = at(new Container(), x, y);
            holder.addChild(sprite, mask);
            sprite.setMask({ mask, inverse });
            stage.addChild(holder);
            return holder;
        };
        masked(10, 10, (m) => m.rect(20, 20, 70, 90));
        masked(160, 10, (m) => m.circle(64, 64, 50));
        masked(310, 10, (m) => m.star(64, 64, 5, 64, 26));
        masked(10, 170, (m) => m.circle(64, 64, 50), true);
        masked(160, 170, (m) => m.rect(10, 10, 60, 60).rect(40, 40, 70, 70));
        const both = masked(310, 170, (m) => m.roundRect(10, 10, 100, 100, 20));
        const outer = at(new Graphics().rect(0, 0, 70, 200).fill(0), 310, 150);
        stage.addChild(outer);
        both.mask = outer;
    },

    // Masks inside masks, and all that can be drawn under them.
    masksWithin(stage, PIXI, app) {
        const { Graphics, Sprite, Texture, Container, RenderTexture, BlurFilter } = PIXI;
        const texture = Texture.from(picture(100));
        const show = (x, y, ...children) => {
            const group = at(new Container(), x, y);
            group.addChild(at(new Graphics().rect(0, 0, 110, 130).fill(0x35506b), 0, 0), ...children);
            return group;
        };
        const masked = (group, shape, inverse = false) => {
            const holder = new Container();
            holder.addChild(group, shape);
            group.setMask({ mask: shape, inverse });
            return holder;
        };
        const star = () => new Graphics().star(55, 60, 5, 55, 25).fill(0xffffff);
        // Pieces that lie over each other count once.
        const pair = () => new Graphics().circle(35, 50, 32).fill(0xffffff).circle(70, 70, 32).fill(0xffffff);
        const box = () => new Graphics().rect(20, 20, 70, 80).fill(0xffffff);

        const inner = masked(show(0, 0, new Sprite(texture)), pair());
        stage.addChild(at(masked(inner, star()), 10, 10));
        // Turned-round masks within others are in features.test.ts: PixiJS forgets the outer one.
        const hole = masked(show(0, 0, new Sprite(texture)), pair(), true);
        stage.addChild(at(hole, 130, 10));

        const soft = new Sprite(texture);
        soft.filters = [new BlurFilter({ strength: 4 })];
        stage.addChild(at(masked(show(0, 0, soft), star()), 10, 170));
        const into = RenderTexture.create({ width: 110, height: 130 });
        app.renderer.render({ container: masked(show(0, 0, new Sprite(texture)), pair(), true), target: into });
        stage.addChild(at(masked(new Sprite(into), box()), 130, 170));
        const later = at(new Graphics().circle(40, 40, 40).fill(0xffcc00), 260, 180);
        stage.addChild(at(masked(show(0, 0, later), pair()), 370, 10), at(new Graphics().rect(0, 0, 90, 90).fill(0x66ddaa), 260, 190));
    },

    blending(stage, { Graphics }) {
        ['normal', 'add', 'multiply', 'screen'].forEach((blendMode, i) => {
            const x = 20 + i * 115;
            stage.addChild(new Graphics().rect(x, 30, 90, 160).fill(0x4060a0));
            const g = new Graphics().circle(x + 45, 90, 40).fill({ color: 0xffa040, alpha: 0.7 });
            g.rect(x + 20, 130, 50, 90).fill({ color: 0x60ff90, alpha: 0.5 });
            g.blendMode = blendMode;
            stage.addChild(g);
        });
    },

    order(stage, { Graphics, Container }) {
        const box = (color, x, y, zIndex) => {
            const g = at(new Graphics().rect(0, 0, 80, 80).fill(color), x, y);
            g.zIndex = zIndex;
            return g;
        };
        const sorted = new Container({ sortableChildren: true });
        sorted.addChild(box(0xff5555, 20, 20, 3), box(0x55ff55, 60, 40, 1), box(0x5555ff, 90, 70, 2));
        const plain = at(new Container(), 220, 0);
        plain.addChild(box(0xff5555, 20, 20, 0), box(0x55ff55, 60, 40, 0), box(0x5555ff, 90, 70, 0));
        const hidden = box(0xffffff, 0, 200, 0);
        hidden.visible = false;
        const clear = box(0xffffff, 100, 200, 0);
        clear.renderable = false;
        stage.addChild(sorted, plain, hidden, clear);
    },

    filters(stage, PIXI) {
        const { Sprite, Texture, Container, Graphics, Rectangle } = PIXI;
        const { BlurFilter, ColorMatrixFilter, AlphaFilter, DisplacementFilter, NoiseFilter } = PIXI;
        const texture = Texture.from(picture());
        const show = (x, y, filters, more) => stage.addChild(at(new Sprite({ texture, filters, ...more }), x, y));
        show(14, 14, [new BlurFilter({ strength: 4 })]);
        show(100, 14, new BlurFilter({ strengthX: 10, strengthY: 0, quality: 2, kernelSize: 9 }));
        const colors = new ColorMatrixFilter();
        colors.hue(90);
        colors.saturate(0.5, true);
        show(190, 14, [colors], { rotation: 0.2, alpha: 0.7 });
        const sepia = new ColorMatrixFilter();
        sepia.sepia();
        sepia.alpha = 0.6;
        show(270, 14, [sepia, stripes(PIXI), new AlphaFilter({ alpha: 0.5 })]);
        // Hidden in part by the edges of the stage.
        show(440, -20, [stripes(PIXI)], { scale: 1.2 });
        show(350, 14, [new NoiseFilter({ noise: 0, seed: 0.5 })]).filterArea = new Rectangle(0, 0, 40, 64);

        const map = at(new Sprite({ texture, scale: 2, rotation: 0.3 }), 60, 100);
        const pushed = at(new Graphics().rect(0, 0, 110, 80).fill(0x8ac926).circle(40, 40, 24).fill(0xff595e), 14, 110);
        pushed.filters = new DisplacementFilter({ sprite: map, scale: 30 });
        stage.addChild(map, pushed);

        // A filter in a filter, in a turned group under a mask.
        const group = at(new Container({ rotation: -0.15, scale: 1.2 }), 160, 130);
        const inner = at(new Sprite({ texture, filters: [stripes(PIXI)] }), 50, 10);
        group.addChild(new Graphics().roundRect(0, 0, 130, 90, 20).fill(0x1982c4), inner);
        group.filters = [new BlurFilter({ strength: 1.5 })];
        const mask = at(new Graphics().rect(0, 0, 150, 90).fill(0xffffff), 165, 120);
        group.mask = mask;
        stage.addChild(group, mask);

        const added = at(new Graphics().circle(40, 40, 40).fill(0xff8800), 350, 110);
        added.filters = new ColorMatrixFilter({ blendMode: 'add' });
        stage.addChild(at(new Graphics().rect(0, 0, 50, 90).fill(0x225588), 340, 110), added);
        // Much the same at half the resolution, and only under a parent that is scaled.
        const small = at(new Container({ scale: 0.5 }), 340, 220);
        small.addChild(new Sprite({ texture, scale: 2, filters: [new BlurFilter({ strength: 3, resolution: 0.5 })] }));
        stage.addChild(small);
    },

    shaders(stage, PIXI) {
        const { Mesh, MeshGeometry, Geometry, Shader, State, Texture, Buffer, UniformGroup } = PIXI;
        const texture = Texture.from(picture());
        const plain = Shader.from({
            gl: {
                vertex,
                fragment: `#version 300 es
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uPicture;
uniform sampler2D uNumbers;
uniform vec4 uColor;
uniform mat2 uTurn;
uniform vec2 uShift;
void main() {
    vec4 data = texelFetch(uNumbers, ivec2(int(vUV.x * 4.0), 0), 0);
    finalColor = (texture(uPicture, uTurn * vUV + uShift) + vec4(data.rgb - 100.0, 0.0)) * uColor;
}`,
            },
            gpu: gpu(`${wgslUniforms}
struct MyUniforms { uShift: vec2<f32>, uTurn: mat2x2<f32> }
@group(2) @binding(0) var uPicture: texture_2d<f32>;
@group(2) @binding(1) var uPictureSampler: sampler;
@group(2) @binding(2) var uNumbers: texture_2d<f32>;
@group(2) @binding(3) var<uniform> mine: MyUniforms;
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vertexMain(@location(0) aPosition: vec2<f32>, @location(1) aUV: vec2<f32>) -> VSOutput {
    return VSOutput(place(aPosition), aUV);
}
@fragment fn fragmentMain(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let data = textureLoad(uNumbers, vec2<i32>(i32(uv.x * 4.0), 0), 0);
    let color = textureSampleLevel(uPicture, uPictureSampler, mine.uTurn * uv + mine.uShift, 0.0);
    return (color + vec4(data.rgb - 100.0, 0.0)) * localUniforms.uColor;
}`),
            resources: {
                uPicture: texture.source,
                uPictureSampler: texture.source.style,
                uNumbers: new PIXI.BufferImageSource({
                    resource: new Float32Array([100, 100, 100, 1, 100.4, 100, 100, 1, 100, 100.4, 100, 1, 100, 100, 100.4, 1]),
                    width: 4,
                    height: 1,
                    format: 'rgba32float',
                    scaleMode: 'nearest',
                    alphaMode: 'no-premultiply-alpha',
                }),
                mine: new UniformGroup({
                    uShift: { value: new Float32Array([0, 1]), type: 'vec2<f32>' },
                    uTurn: { value: new Float32Array([0, -1, 1, 0]), type: 'mat2x2<f32>' },
                }),
            },
        });
        const square = new MeshGeometry({
            positions: new Float32Array([0, 0, 100, 10, 90, 100, 0, 80]),
            uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        });
        stage.addChild(at(new Mesh({ geometry: square, shader: plain }), 10, 10));
        stage.addChild(at(new Mesh({ geometry: square, shader: plain, rotation: 0.3, tint: 0xff88ff, alpha: 0.6 }), 160, 10));
        const added = at(new Mesh({ geometry: square, shader: plain, state: State.for2d() }), 230, 20);
        added.blendMode = 'add';
        stage.addChild(added);

        // Corners and colours in one buffer, a place for each instance in another.
        const body = new Buffer({ data: new Float32Array([0, -12, 1, 0.5, 0, 12, 10, 1, 1, 0, -12, 10, 1, 0, 0.4]), usage: 40 });
        const places = new Float32Array(24);
        for (let i = 0; i < 12; i++) places.set([20 + (i % 6) * 34, 20 + Math.floor(i / 6) * 34], i * 2);
        const many = new Geometry({
            attributes: {
                aCorner: { buffer: body, format: 'float32x2', stride: 20, offset: 0 },
                aColor: { buffer: body, format: 'float32x3', stride: 20, offset: 8 },
                aPlace: { buffer: new Buffer({ data: places, usage: 40 }), format: 'float32x2', stride: 8, offset: 0, instance: true },
            },
            instanceCount: 12,
        });
        const colored = Shader.from({
            gl: {
                vertex: `in vec2 aCorner;
in vec2 aPlace;
in vec3 aColor;
out vec3 vColor;
uniform mat3 uProjectionMatrix;
uniform mat3 uTransformMatrix;
void main() {
    gl_Position = vec4((uProjectionMatrix * uTransformMatrix * vec3(aCorner + aPlace, 1.0)).xy, 0.0, 1.0);
    vColor = aColor;
}`,
                fragment: 'in vec3 vColor;\nout vec4 finalColor;\nvoid main() { finalColor = vec4(vColor, 1.0); }',
            },
            gpu: gpu(`${wgslUniforms}
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) color: vec3<f32> }
@vertex fn vertexMain(@location(0) aCorner: vec2<f32>, @location(1) aPlace: vec2<f32>, @location(2) aColor: vec3<f32>) -> VSOutput {
    return VSOutput(place(aCorner + aPlace), aColor);
}
@fragment fn fragmentMain(@location(0) color: vec3<f32>) -> @location(0) vec4<f32> { return vec4(color, 1.0); }`),
        });
        stage.addChild(at(new Mesh({ geometry: many, shader: colored }), 10, 130));

        // Lines, and no smoothing at their edges to differ about: they are straight.
        const grid = [];
        for (let i = 0; i <= 5; i++) grid.push(i * 20, 0, i * 20, 100);
        const lines = new Geometry({
            topology: 'line-list',
            attributes: {
                aCorner: new Float32Array(grid),
                aPlace: new Float32Array(grid.length).fill(0.5),
                aColor: { buffer: new Float32Array((grid.length / 2) * 3).fill(0.8), format: 'float32x3' },
            },
        });
        stage.addChild(at(new Mesh({ geometry: lines, shader: colored }), 250, 130));

        // A shader under a mask, and one in a filter.
        const round = at(new PIXI.Graphics().circle(0, 0, 40).fill(0xffffff), 70, 265);
        const masked = at(new Mesh({ geometry: square, shader: plain }), 20, 215);
        masked.mask = round;
        const blurred = at(new Mesh({ geometry: square, shader: plain }), 150, 215);
        blurred.filters = [new PIXI.BlurFilter({ strength: 3 })];
        stage.addChild(masked, round, blurred);
    },

    targets(stage, PIXI, app) {
        const { RenderTexture, Sprite, Texture, Graphics, Container, Matrix, Rectangle } = PIXI;
        const texture = Texture.from(picture());
        const paint = RenderTexture.create({ width: 100, height: 80 });
        const brush = new Graphics().circle(0, 0, 14).fill(0xffcb77).rect(-4, -4, 30, 8).fill(0x17c3b2);
        for (let i = 0; i < 5; i++) {
            const transform = new Matrix().rotate(i).translate(15 + i * 17, 40);
            app.renderer.render({ container: brush, target: paint, clear: i === 0, clearColor: [0.4, 0.1, 0.5, 0.5], transform });
        }
        stage.addChild(at(new Sprite(paint), 10, 10), at(new Sprite({ texture: paint, rotation: 0.4, alpha: 0.6 }), 170, 10));

        const scene = new Container();
        scene.addChild(new Sprite({ texture, x: -20, y: 10, rotation: 0.3 }), new Sprite({ texture, x: 40, blendMode: 'multiply' }));
        const taken = app.renderer.generateTexture({ target: scene, resolution: 2, clearColor: 0x335577, defaultAnchor: { x: 0.5, y: 0.5 } });
        stage.addChild(at(new Sprite(taken), 340, 70));
        const part = app.renderer.generateTexture({ target: scene, frame: new Rectangle(10, 10, 50, 40) });
        stage.addChild(at(new Sprite({ texture: part, scale: 2 }), 10, 120));

        // A picture of a picture, with filters and masks on the way, and then a smaller one.
        const second = new Container();
        const framed = at(new Sprite({ texture: paint, filters: [new PIXI.BlurFilter({ strength: 2 })] }), 10, 10);
        const shade = new Graphics().circle(60, 50, 45).fill(0xffffff);
        second.addChild(framed, shade);
        second.mask = shade;
        const nested = RenderTexture.create({ width: 20, height: 20 });
        nested.resize(120, 110);
        app.renderer.render({ container: second, target: nested, clearColor: 0x222222 });
        stage.addChild(at(new Sprite(nested), 130, 140));

        // Taken out with what was drawn there before, and erased in part.
        const holes = new Container();
        holes.addChild(new Graphics().rect(0, 0, 100, 80).fill(0xff595e), new Graphics({ blendMode: 'erase' }).circle(50, 40, 25).fill({ color: 0xffffff, alpha: 0.7 }));
        stage.addChild(at(new Sprite(app.renderer.generateTexture(holes)), 280, 200));
    },

    pictureMasks(stage, { Sprite, Texture, Graphics, Container, Rectangle }) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const context = canvas.getContext('2d');
        const fade = context.createLinearGradient(0, 0, 64, 64);
        fade.addColorStop(0, 'rgba(255, 255, 255, 1)');
        fade.addColorStop(0.5, 'rgba(255, 128, 0, 1)');
        fade.addColorStop(1, 'rgba(0, 0, 255, 0.2)');
        context.fillStyle = fade;
        context.fillRect(0, 0, 64, 64);
        const shade = Texture.from(canvas);
        const scene = () => new Graphics().rect(0, 0, 130, 100).fill(0x8ac926).circle(50, 50, 30).fill(0xffca3a);
        const masked = (x, y, options, sprite) => {
            const group = at(new Container(), x, y);
            const mask = new Sprite({ texture: shade, x: 10, y: 10, scale: 1.3, ...sprite });
            const body = scene();
            group.addChild(body, mask);
            if (options) body.setMask({ mask, ...options });
            else body.mask = mask;
            stage.addChild(group);
            return group;
        };
        masked(10, 10);
        masked(160, 10, { inverse: true });
        masked(310, 10, { channel: 'alpha' });
        masked(10, 160, null, { rotation: 0.4, x: 50 }).rotation = -0.1;
        const trimmed = new Texture({
            source: shade.source,
            frame: new Rectangle(16, 16, 40, 30),
            orig: new Rectangle(0, 0, 64, 64),
            trim: new Rectangle(4, 20, 40, 30),
        });
        masked(160, 160, null, { texture: trimmed, anchor: 0.1 });
        // A plain rectangle is a shape.
        masked(310, 160, null, { texture: Texture.WHITE, width: 70, height: 50, rotation: 0.3, x: 40 });
    },

    cached(stage, PIXI, app) {
        const { Container, Sprite, Graphics, Texture } = PIXI;
        const build = () => {
            const group = new Container({ alpha: 0.6, tint: 0xffddaa });
            const body = new Sprite({ texture: Texture.from(picture()), x: -10, y: -6 });
            group.addChild(body, new Graphics().circle(50, 40, 25).fill({ color: 0x1982c4, alpha: 0.5 }));
            return group;
        };
        const still = at(build(), 30, 30);
        const turned = at(build(), 160, 40);
        turned.rotation = 0.4;
        turned.scale.set(1.5);
        const filtered = at(build(), 300, 30);
        filtered.filters = [new PIXI.BlurFilter({ strength: 3 })];
        stage.addChild(still, turned, filtered);
        for (const group of [still, turned, filtered]) group.cacheAsTexture(true);
        app.render();
        // Not seen until told: the picture is kept.
        still.children[0].x = 30;
        turned.children[0].x = 30;
        turned.updateCacheTexture();
        still.position.set(40, 180);
    },

    blendModes(stage, { Sprite, Texture, Graphics, Container }) {
        const modes = [
            'color', 'color-burn', 'color-dodge', 'darken', 'difference', 'divide',
            'exclusion', 'hard-light', 'hard-mix', 'lighten', 'linear-burn', 'linear-dodge',
            'linear-light', 'luminosity', 'negation', 'overlay', 'pin-light', 'saturation',
            'soft-light', 'subtract', 'vivid-light', 'min', 'max', 'erase',
        ];
        const texture = Texture.from(picture());
        modes.forEach((blendMode, i) => {
            const cell = at(new Container(), 6 + (i % 6) * 79, 6 + Math.floor(i / 6) * 78);
            const back = new Graphics();
            [0xff8030, 0x30a060, 0x3050c0, 0xe0e0d0, 0x202020, 0x907050].forEach((color, k) => {
                back.rect(0, k * 12, 72, 12).fill(color);
            });
            const front = new Container({ blendMode });
            front.addChild(new Sprite({ texture, x: 4, y: 4, scale: 0.6 }));
            front.addChild(new Graphics().circle(50, 46, 20).fill({ color: 0xc08040, alpha: 0.7 }));
            cell.addChild(back, front);
            stage.addChild(cell);
        });
    },

    behind(stage, PIXI) {
        const { Sprite, Texture, Graphics, Container, Filter, AlphaFilter, RenderTexture } = PIXI;
        const texture = Texture.from(picture());
        for (let i = 0; i < 12; i++) {
            stage.addChild(new Graphics().rect(i * 40, 0, 20, 320).fill(i % 2 ? 0x8ac926 : 0xff595e));
        }
        // Glass: shows what is behind it, moved and darker.
        const glass = Filter.from({
            gl: {
                vertex: `in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
void main() {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}`,
                fragment: `in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uBackTexture;
uniform highp vec4 uInputSize;
void main() {
    vec2 moved = max(vTextureCoord - vec2(10.0, 0.0) * uInputSize.zw, vec2(0.0));
    finalColor = texture(uBackTexture, moved) * vec4(0.6, 0.8, 0.9, 1.0) * texture(uTexture, vTextureCoord).a;
}`,
            },
            gpu: gpu(`
struct GlobalFilterUniforms {
    uInputSize: vec4<f32>,
    uInputPixel: vec4<f32>,
    uInputClamp: vec4<f32>,
    uOutputFrame: vec4<f32>,
    uGlobalFrame: vec4<f32>,
    uOutputTexture: vec4<f32>,
}
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(0) @binding(3) var uBackTexture: texture_2d<f32>;
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vertexMain(@location(0) aPosition: vec2<f32>) -> VSOutput {
    var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
    position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
    return VSOutput(vec4(position, 0.0, 1.0), aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw));
}
@fragment fn fragmentMain(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let moved = max(uv - vec2(10.0, 0.0) * gfu.uInputSize.zw, vec2(0.0));
    let front = textureSample(uTexture, uSampler, uv);
    return textureSample(uBackTexture, uSampler, moved) * vec4(0.6, 0.8, 0.9, 1.0) * front.a;
}`),
            blendRequired: true,
            resolution: 'inherit',
        });
        const round = () => new Graphics().roundRect(0, 0, 100, 80, 20).fill(0xffffff);
        const pane = at(round(), 20, 20);
        pane.filters = [glass];
        // Partly off the screen, and turned.
        const corner = at(round(), 430, 20);
        corner.rotation = 0.3;
        corner.filters = [glass];
        // In a picture of its own: what is behind is what was drawn there.
        const group = at(new Container(), 160, 20);
        const inner = at(new Sprite({ texture, scale: 1.2 }), 30, 10);
        inner.blendMode = 'difference';
        group.addChild(new Graphics().rect(0, 0, 90, 70).fill(0x2060c0), inner);
        group.filters = [new AlphaFilter({ alpha: 0.9, resolution: 'inherit' })];
        // Each with what is behind it, its neighbour included.
        const row = at(new Container(), 280, 20);
        row.addChild(new Graphics().rect(0, 0, 130, 80).fill(0xa0a040));
        ['overlay', 'overlay', 'exclusion'].forEach((blendMode, i) => {
            const one = at(new Graphics().circle(0, 0, 26).fill({ color: 0xff80c0, alpha: 0.8 }), 30 + i * 32, 40);
            one.blendMode = blendMode;
            row.addChild(one);
        });
        // Under a mask, and faded.
        const masked = at(new Container({ alpha: 0.8 }), 20, 170);
        const mask = new Graphics().poly([0, 60, 60, 0, 120, 60, 60, 120]).fill(0xffffff);
        const lit = new Sprite({ texture: Texture.WHITE, width: 120, height: 120, tint: 0x80ffc0 });
        lit.blendMode = 'color-burn';
        masked.addChild(lit, mask);
        masked.mask = mask;
        // In a texture that is drawn into.
        const target = RenderTexture.create({ width: 120, height: 100 });
        const scene = new Container();
        const over = at(new Graphics().rect(0, 0, 60, 60).fill(0xc0c0ff), 30, 20);
        over.blendMode = 'linear-burn';
        scene.addChild(new Graphics().rect(10, 10, 100, 50).fill(0xffc040), over);
        window.app.renderer.render({ container: scene, target, clearColor: 0x406040 });
        stage.addChild(pane, corner, group, row, masked, at(new Sprite(target), 180, 180));
    },

    depth(stage, PIXI) {
        const { Mesh, State, Container, AlphaFilter } = PIXI;
        const geometry = cube(PIXI);
        const shader = solid(PIXI);
        const shape = (x, y, options) => {
            const state = Object.assign(State.for2d(), options);
            const mesh = at(new Mesh({ geometry, shader, state }), x, y);
            stage.addChild(mesh);
            return mesh;
        };
        const tested = { depthTest: true, depthMask: true };
        shape(60, 70, tested);
        shape(170, 70, {});
        // Two that reach into each other.
        shape(270, 70, tested);
        shape(300, 85, tested).rotation = 0.5;
        // Seen, but not in the way of what comes after.
        shape(400, 70, { depthTest: true, depthMask: false });
        shape(420, 90, tested);
        shape(60, 190, { culling: true });
        shape(170, 190, { cullMode: 'front' });
        shape(280, 190, { cullMode: 'back' }).scale.x = -1;
        // In a picture of its own. PixiJS gives that no depth, so there it goes without.
        const group = at(new Container(), 400, 190);
        const pair = [new Mesh({ geometry, shader }), at(new Mesh({ geometry, shader }), 30, 15)];
        for (const { state } of pair) Object.assign(state, tested);
        pair[1].rotation = 0.5;
        group.addChild(...pair);
        if (PIXI.World) group.filters = [new AlphaFilter({ antialias: 'inherit' })];
        // Moved nearer, what lies in the same place wins.
        const plane = shape(60, 280, tested);
        plane.scale.set(1.4, 0.4);
        const sticker = shape(60, 280, { ...tested, polygonOffset: -40 });
        sticker.scale.set(1.4, 0.4);
        sticker.skew.set(0.4, 0);
        // One of them under a mask, and the other not.
        const cut = shape(200, 275, tested);
        shape(225, 285, tested).rotation = 0.5;
        cut.mask = stage.addChild(at(new PIXI.Graphics().circle(0, 0, 30).fill(0xffffff), 205, 275));
        stage.addChild(group);
    },

    blocks(stage, PIXI) {
        const { Mesh, MeshGeometry, Shader, UniformGroup, Buffer, BufferUsage, BufferResource, BindGroup, Matrix } = PIXI;
        const geometry = new MeshGeometry({
            positions: new Float32Array([0, 0, 140, 0, 140, 120, 0, 120]),
            uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        });
        const isWebGPU = window.app.renderer.name === 'webgpu';
        const weights = new Float32Array([0.2, 1, 0.5, 0.8]);
        const colors = new Float32Array([9, 9, 9, 9, 1, 0.4, 0.3, 1, 0.3, 0.8, 1, 1]);
        const source = `
uniform sampler2D uTexture;
layout(std140) uniform look {
    float uCount;
    vec2 uShift;
    vec3 uTint;
    float uMix;
    mat3 uTurn;
    mat2 uSwap;
    float uWeights[4];
};
layout(std140) uniform palette { vec4 uColors[2]; };`;
        const programs = PIXI.Shader.from({
            gl: {
                vertex,
                fragment: `#version 300 es
in vec2 vUV;
out vec4 finalColor;
${source}
void main() {
    vec2 at = uSwap * (uTurn * vec3(vUV, 1.0)).xy + uShift;
    int band = int(mod(floor(at.x * uCount), 4.0));
    vec4 color = uColors[int(mod(floor(at.y * uCount), 2.0))];
    finalColor = vec4(mix(color.rgb, uTint, uMix) * uWeights[band], 1.0);
}`,
            },
            gpu: gpu(`${wgslUniforms}
struct Look {
    uCount: f32,
    uShift: vec2<f32>,
    uTint: vec3<f32>,
    uMix: f32,
    uTurn: mat3x3<f32>,
    uSwap: mat2x2<f32>,
}
struct Palette { uColors: array<vec4<f32>, 2> }
@group(2) @binding(0) var<uniform> look: Look;
@group(2) @binding(1) var<uniform> palette: Palette;
@group(2) @binding(2) var<storage, read> weights: array<f32>;
struct VSOutput { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vertexMain(@location(0) aPosition: vec2<f32>, @location(1) aUV: vec2<f32>) -> VSOutput {
    return VSOutput(place(aPosition), aUV);
}
@fragment fn fragmentMain(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let at = look.uSwap * (look.uTurn * vec3(uv, 1.0)).xy + look.uShift;
    let band = u32(floor(at.x * look.uCount)) % arrayLength(&weights);
    let color = palette.uColors[u32(floor(at.y * look.uCount)) % 2u];
    return vec4(mix(color.rgb, look.uTint, look.uMix) * weights[band], 1.0);
}`),
        });
        const { glProgram, gpuProgram } = programs;
        const look = new UniformGroup(
            {
                uCount: { value: 6, type: 'f32' },
                uShift: { value: [0.5, 1], type: 'vec2<f32>' },
                uTint: { value: [0.9, 0.8, 0.2], type: 'vec3<f32>' },
                uMix: { value: 0.25, type: 'f32' },
                uTurn: { value: new Matrix().rotate(0.3), type: 'mat3x3<f32>' },
                uSwap: { value: new Float32Array([0, 1, 1, 0]), type: 'mat2x2<f32>' },
                // Arrays of numbers cannot be in a uniform block of WGSL.
                ...(!isWebGPU && { uWeights: { value: weights, type: 'f32', size: 4 } }),
            },
            { ubo: true },
        );
        const buffer = new Buffer({
            // The block starts where PixiJS allows it to: at a multiple of 256 bytes.
            data: new Float32Array(64 + 8).map((_, i) => colors[i - 60] ?? 0),
            usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        const palette = new BufferResource({ buffer, offset: 256, size: 32 });
        const storage = new Buffer({ data: weights, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST });
        const resources = { look, palette, ...(isWebGPU && { weights: storage }) };
        const named = new Shader({ glProgram, gpuProgram, resources });
        // The same by number, as in a WGSL shader, and with names for GLSL.
        const group = new BindGroup({ 0: look, 1: palette, ...(isWebGPU && { 2: storage }) });
        const groupMap = { 2: { 0: 'look', 1: 'palette', ...(isWebGPU && { 2: 'weights' }) } };
        const grouped = new Shader({ glProgram, gpuProgram, groups: { 2: group }, groupMap });
        stage.addChild(at(new Mesh({ geometry, shader: named }), 30, 30));
        stage.addChild(at(new Mesh({ geometry, shader: grouped }), 200, 30));
    },

    smooth(stage, PIXI, app) {
        const { Graphics, Sprite, Container, RenderTexture, AlphaFilter, Mesh, MeshGeometry, Texture, Rectangle, State } = PIXI;
        const star = () => new Graphics().star(50, 50, 7, 45, 20, 0.1).fill(0xffca3a).circle(50, 50, 12).fill(0x1982c4);
        [true, false].forEach((antialias, i) => {
            const target = RenderTexture.create({ width: 100, height: 100, antialias });
            app.renderer.render({ container: star(), target });
            stage.addChild(at(new Sprite(target), 10 + i * 110, 10));
        });
        ['on', 'inherit', 'off'].forEach((antialias, i) => {
            const one = at(star(), 10 + i * 110, 110);
            one.filters = [new AlphaFilter({ alpha: 0.9, antialias }), new AlphaFilter({ antialias })];
            stage.addChild(one);
        });
        const cached = at(new Container(), 340, 110);
        cached.addChild(star());
        cached.cacheAsTexture(true);
        stage.addChild(cached, at(new Sprite(app.renderer.generateTexture(star())), 230, 10));
        // Meshes that show part of a texture, repeat it, or leave out one side.
        const part = new Texture({ source: Texture.from(picture()).source, frame: new Rectangle(16, 8, 40, 48) });
        const tiles = Texture.from(picture(32));
        tiles.source.style.addressMode = 'repeat';
        const quad = (size) =>
            new MeshGeometry({
                positions: new Float32Array([0, 0, 90, 10, 80, 90, 0, 80]),
                uvs: new Float32Array([0, 0, size, 0, size, size, 0, size]),
                indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
            });
        stage.addChild(at(new Mesh({ geometry: quad(1), texture: part, tint: 0xffe0c0, alpha: 0.8 }), 340, 10));
        stage.addChild(at(new Mesh({ geometry: quad(3), texture: tiles }), 10, 220));
        ['front', 'back'].forEach((cullMode, i) => {
            const state = Object.assign(State.for2d(), { cullMode });
            stage.addChild(at(new Mesh({ geometry: quad(1), texture: Texture.WHITE, state, tint: 0xff595e }), 120 + i * 100, 220));
        });
        const masked = at(new Mesh({ geometry: quad(2), texture: tiles }), 340, 220);
        const hole = at(new Graphics().circle(45, 45, 30).fill(0xffffff), 340, 220);
        masked.mask = hole;
        stage.addChild(masked, hole);
    },
};
