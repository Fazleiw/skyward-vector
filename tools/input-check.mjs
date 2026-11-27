// Real-input checks in headless Chrome (Node 22+, standard library only). Replaces the old prop
// probe, which wrote the throttle straight into the flight model. Here every control goes through
// DevTools Input.dispatchKeyEvent into the game's own key handlers, and the frame loop is stepped
// by hand at 60 Hz (one real WebGL frame per page proves drawing, then rendering is switched off so
// a few thousand frames run in seconds). Checks: T starts the Capung hop from the hangar; Shift and
// Ctrl spin the two-blade prop up and down with a reversible blur; the live day cockpit has a sky
// environment map; the Rajawali walk goes aft to the last row and back; W held through C does not
// pitch the aircraft; URL mode precedence routes the range to the Walet. Prints every check and
// any console error, exception or request outside game/; exits 1 on any failure.
//
//   node tools/input-check.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createReadStream, mkdtempSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const gameRoot = resolve(here, '..', 'game');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const KEYS = { KeyW: ['w', 87], KeyS: ['s', 83], KeyC: ['c', 67], KeyT: ['t', 84], KeyR: ['r', 82], KeyP: ['p', 80], ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17] };

function serve() {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = resolve(join(gameRoot, normalize(p)));
      if (!file.startsWith(gameRoot + sep)) return res.writeHead(403).end();
      try {
        const st = statSync(file);
        res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'content-length': st.size });
        createReadStream(file).pipe(res);
      } catch {
        res.writeHead(404).end('not found');
      }
    });
    server.listen(0, '127.0.0.1', () => ok(server));
  });
}

function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'sv-input-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--window-size=1280,720', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((ok, fail) => {
    let buf = '';
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) ok({ proc, ws: m[1] });
    });
    proc.on('exit', (c) => fail(new Error(`chrome exited ${c}`)));
  });
}

function connect(url) {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve: r, reject: j } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) j(new Error(msg.error.message));
        else r(msg.result);
      } else if (msg.method) for (const l of listeners) l(msg);
    };
    ws.onerror = fail;
    ws.onopen = () => ok({
      send(method, params = {}, sessionId) {
        const msgId = ++id;
        ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
        return new Promise((r, j) => pending.set(msgId, { resolve: r, reject: j }));
      },
      on(fn) { listeners.push(fn); },
      close() { ws.close(); },
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await serve();
const origin = `http://127.0.0.1:${server.address().port}`;
const chrome = await launch();
const cdp = await connect(chrome.ws);
let failed = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`ok   ${name}${detail ? ` · ${JSON.stringify(detail)}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} · ${e.message}`);
  }
}

// One page: boot with the frame loop held, draw one real frame, then step frames by hand.
async function page(query, body) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const problems = [];
  cdp.on((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) problems.push(`request outside game/: ${u}`);
    }
  });
  for (const d of ['Runtime.enable', 'Page.enable', 'Network.enable']) await send(d);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = () => 0;' });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const read = (expr) => evaluate(`(() => { const g = window.__game; return ${expr}; })()`);
  const step = (n) => evaluate(`(() => { for (let i = 0; i < ${n}; i++) __game.frame(1 / 60); return __game.time; })()`);
  const key = (code, type) => send('Input.dispatchKeyEvent', { type, code, key: KEYS[code][0], windowsVirtualKeyCode: KEYS[code][1] });
  const press = async (code) => {
    await key(code, 'keyDown');
    await step(2);
    await key(code, 'keyUp');
    await step(1);
  };
  const hold = async (code, frames) => {
    await key(code, 'keyDown');
    await step(frames);
    await key(code, 'keyUp');
  };
  try {
    await send('Page.navigate', { url: `${origin}/index.html${query}` });
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      await sleep(300);
      ready = await evaluate('!!window.__game').catch(() => false);
    }
    assert(ready, `boot failed: ${await evaluate('document.getElementById("boot")?.textContent').catch(() => '?')}`);
    await step(1);
    const draws = await read('g.renderer.info.render.calls');
    assert(draws > 0, 'no WebGL draw calls');
    await evaluate('(__game.renderer.render = () => null, true)');
    await body({ read, step, press, hold, key, draws });
    if (problems.length) throw new Error(`page problems: ${problems.join(' | ')}`);
  } catch (e) {
    failed++;
    console.log(`FAIL page ${query || '(hangar)'} · ${e.message}`);
  } finally {
    await cdp.send('Target.closeTarget', { targetId });
  }
}

try {
  await page('', async ({ read, step, press, hold, draws }) => {
    await check('T in the hangar starts the Capung hop', async () => {
      await press('KeyT');
      const s = await read('({ aircraft: g.aircraftId, mode: g.mode, state: g.state, phase: g.hop.phase })');
      assert.deepEqual(s, { aircraft: 'capung', mode: 'hop', state: 'flight', phase: 'ready' });
      return { draws, ...s };
    });
    const prop = () => read('({ rpm: Math.round(g.flight.rpm), throttle: +g.flight.throttle.toFixed(2), ...g.model.propState()[0] })');
    await check('Shift spins the two-blade prop up into a blur, Ctrl winds it back', async () => {
      const idle = await prop();
      await hold('ShiftLeft', 230);
      const full = await prop();
      await hold('ControlLeft', 370);
      await step(240);
      const low = await prop();
      assert.equal(idle.blades, 2);
      assert(idle.spinnerOnHub, 'spinner not on the hub');
      assert(full.rpm > 2500 && full.rpm > idle.rpm, `rpm ${idle.rpm} → ${full.rpm}`);
      assert(full.discAlpha > idle.discAlpha && full.bladeAlpha < idle.bladeAlpha, 'no blur at full power');
      assert(low.rpm < full.rpm * 0.5 && low.discAlpha < full.discAlpha, `did not wind back: ${low.rpm} rpm, disc ${low.discAlpha}`);
      return { rpm: [idle.rpm, full.rpm, low.rpm], disc: [idle.discAlpha, full.discAlpha, low.discAlpha].map((v) => +v.toFixed(2)) };
    });
    await check('P freezes the prop, R resets the hop', async () => {
      await press('KeyP');
      const a = await prop();
      await step(60);
      assert.deepEqual(await prop(), a);
      await press('KeyP');
      await press('KeyR');
      const h = await read('({ phase: g.hop.phase, ring: g.hop.ringIndex, hull: g.flight.hull })');
      assert.deepEqual(h, { phase: 'ready', ring: 0, hull: 100 });
      return h;
    });
  });

  await page('?mode=travel&aircraft=rajawali', async ({ read, step, press, hold, key }) => {
    await check('live day start: airframe and cockpit carry the sky environment map', async () => {
      const s = await read(`({
        time: g.timeOfDay,
        model: (() => { let n = 0; g.model.group.traverse((o) => { if (o.material?.envMap?.isTexture) n++; }); return n; })(),
        cockpit: (() => { let n = 0; g.cockpit.group.traverse((o) => { if (o.material?.envMap?.isTexture) n++; }); return n; })(),
        combat: g.combat.active === true,
      })`);
      assert(s.time === 'day' && s.model > 0 && s.cockpit > 0 && !s.combat, JSON.stringify(s));
      return s;
    });
    const where = () => read('({ view: g.rig.view, area: g.cockpit.walkArea(), x: +g.cockpit.walk.pos.x.toFixed(2), z: +g.cockpit.walk.pos.z.toFixed(2) })');
    await check('C C stands up in the aisle line; S walks to the last row, W back to the deck', async () => {
      await press('KeyC');
      await press('KeyC');
      const start = await where();
      assert.equal(start.view, 'walk');
      assert(Math.abs(start.x) <= 0.2, `stood up outside the aisle at x ${start.x}`);
      await hold('KeyS', 1000);
      const aft = await where();
      await hold('KeyW', 1100);
      const back = await where();
      assert(aft.area === 'cabin aisle' && aft.z > -7.5, `aft stopped at ${JSON.stringify(aft)}`);
      assert.equal(back.area, 'flight deck');
      return { start, aft, back };
    });
    await check('W held through C back to chase does not pitch; lever and brake kept', async () => {
      const before = await read('({ throttle: g.input.state.throttle, brake: g.input.state.parkingBrake })');
      await key('KeyW', 'keyDown');
      await step(12);
      await press('KeyC');
      await step(20);
      const a = await read('({ view: g.rig.view, pitch: g.input.state.pitch, ctl: g.controls.pitch, throttle: g.input.state.throttle, brake: g.input.state.parkingBrake })');
      await key('KeyW', 'keyUp');
      await step(2);
      assert.equal(a.view, 'chase');
      assert(Math.abs(a.pitch) < 0.05 && Math.abs(a.ctl) < 0.05, `held W leaked: pitch ${a.pitch}`);
      assert(a.throttle === before.throttle && a.brake === before.brake, 'lever or brake changed');
      await key('KeyW', 'keyDown');
      await step(20);
      const fresh = await read('g.input.state.pitch');
      await key('KeyW', 'keyUp');
      assert(fresh < -0.5, `fresh W press did not fly: ${fresh}`);
      return { ...a, freshPitch: +fresh.toFixed(2) };
    });
  });

  for (const [query, want] of [['?mode=combat', 'walet/combat'], ['?mode=combat&aircraft=rajawali', 'walet/combat'], ['?aircraft=walet', 'walet/combat'], ['?aircraft=capung', 'capung/hop']]) {
    await page(query, async ({ read, press }) => {
      await check(`${query} routes to ${want}`, async () => {
        const s = await read('({ pick: `${g.aircraftId}/${g.mode}`, active: g.combat.active, walk: g.cockpit.canWalk })');
        assert.equal(s.pick, want);
        if (want.startsWith('walet')) {
          assert(s.active && !s.walk, 'range not active or fighter walkable');
          await press('KeyC');
          assert.equal(await read('g.rig.view'), 'cockpit');
          await press('KeyC');
          assert.equal(await read('g.rig.view'), 'chase');
        }
        return s;
      });
    });
  }
  await page('?mode=travel&aircraft=walet', async ({ read }) => {
    await check('?mode=travel&aircraft=walet flies travel in a civil aircraft, no range', async () => {
      const s = await read('({ aircraft: g.aircraftId, mode: g.mode, category: g.flight.spec.category, active: g.combat.active })');
      assert(s.mode === 'travel' && s.category === 'civil' && !s.active, JSON.stringify(s));
      return s;
    });
  });
} finally {
  cdp.close();
  chrome.proc.kill('SIGKILL');
  server.close();
}
console.log(failed ? `${failed} check(s) failed` : 'input checks: all passed');
process.exit(failed ? 1 : 0);
