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
};
