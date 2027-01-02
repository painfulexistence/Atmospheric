// A page that only knows PixiJS.
import { Application, Graphics } from 'pixi.js';

const app = new Application();
await app.init({ width: 120, height: 80, background: 0x203040 });
document.body.append(app.canvas);
app.stage.addChild(new Graphics().rect(20, 20, 40, 40).fill(0xffcc00));
app.ticker.addOnce(() => app.ticker.addOnce(() => (window.ready = true)));
