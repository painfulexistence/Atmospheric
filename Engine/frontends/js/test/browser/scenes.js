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
};
