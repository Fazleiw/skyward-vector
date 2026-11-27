// Capture named shots of the game with headless Chrome (Node 22+, standard library only).
// Serves game/ on a local port, drives Chrome over the DevTools protocol, opens
// index.html?shot=<name>, waits for window.__shotReady, saves the frame and prints every console
// error, uncaught exception, failed load and any request that leaves the local server.
//
//   node tools/shot.mjs cover approach --out screenshots --format jpeg --quality 82
//   node tools/shot.mjs approach --out screenshots --format jpeg --quality 88 --quality-tier high
//   node tools/shot.mjs all --out /tmp/shots
import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const gameRoot = resolve(here, '..', 'game');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ALL = ['cover', 'fighter', 'deckDusk', 'capung', 'fighterCockpit', 'capungCockpit', 'capungProp', 'walkAisle', 'cockpit', 'travel', 'walk', 'approach', 'kestrel', 'kepodang', 'alap', 'kestrelCockpit', 'alapCockpit', 'hangar', 'jakartaOverview', 'duskOverview'];

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const outDir = resolve(opt('out', join(tmpdir(), 'skyward-shots')));
const width = Number(opt('width', 1280));
const height = Number(opt('height', 720));
const format = opt('format', 'png');
const quality = Number(opt('quality', 85));
const qualityTier = opt('quality-tier', '');
const timeoutMs = Number(opt('timeout', 300000));
const prefix = opt('prefix', '');
const names = args.length === 0 || args.includes('all') ? ALL : args;
mkdirSync(outDir, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };

function serve() {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = resolve(join(gameRoot, normalize(path)));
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

function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'sv-chrome-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    `--window-size=${width},${height}`, '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((ok, fail) => {
    let buf = '';
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) ok({ proc, ws: m[1] });
    });
    proc.on('exit', (code) => fail(new Error(`chrome exited ${code}`)));
  });
}

// A minimal DevTools protocol client over the built-in WebSocket.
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
    ws.onerror = (e) => fail(e);
    ws.onopen = () => ok({
      send(method, params = {}, sessionId) {
        const msgId = ++id;
        ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
        return new Promise((r, j) => pending.set(msgId, { resolve: r, reject: j }));
      },
      on(fn) {
        listeners.push(fn);
      },
      close() {
        ws.close();
      },
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function capture(cdp, origin, name) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const problems = [];
  cdp.on((msg) => {
    if (msg.sessionId !== sessionId) return;
    const p = msg.params;
    if (msg.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) {
      const textOut = p.args.map((a) => a.value ?? a.description ?? '').join(' ');
      if (!/GPU stall|GL Driver Message/.test(textOut)) problems.push(`console.${p.type}: ${textOut}`);
    }
    if (msg.method === 'Runtime.exceptionThrown') problems.push(`exception: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`);
    if (msg.method === 'Log.entryAdded' && p.entry.level === 'error' && !/GPU stall|GL Driver/.test(p.entry.text)) problems.push(`log: ${p.entry.text} ${p.entry.url || ''}`);
    if (msg.method === 'Network.loadingFailed') problems.push(`load failed: ${p.errorText}`);
    if (msg.method === 'Network.requestWillBeSent') {
      const u = p.request.url;
      if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:') && u !== 'about:blank') problems.push(`NETWORK REQUEST OUTSIDE game/: ${u}`);
    }
  });
  for (const d of ['Runtime.enable', 'Log.enable', 'Page.enable', 'Network.enable']) await cdp.send(d, {}, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  const t0 = Date.now();
  const query = new URLSearchParams({ shot: name });
  if (qualityTier) query.set('quality', qualityTier);
  await cdp.send('Page.navigate', { url: `${origin}/index.html?${query}` }, sessionId);
  let ready = false;
  while (Date.now() - t0 < timeoutMs) {
    await sleep(500);
    try {
      const r = await cdp.send('Runtime.evaluate', { expression: 'window.__shotReady === true || (document.getElementById("boot")?.className === "error" ? "error" : false)', returnByValue: true }, sessionId);
      if (r.result.value === true) {
        ready = true;
        break;
      }
      if (r.result.value === 'error') {
        const b = await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("boot").textContent', returnByValue: true }, sessionId);
        problems.push(`boot line: ${b.result.value}`);
        break;
      }
    } catch {
      /* page still loading */
    }
  }
  if (!ready) problems.push(`not ready after ${Math.round((Date.now() - t0) / 1000)} s`);
  await sleep(400);
  const shotOpts = format === 'jpeg' ? { format: 'jpeg', quality } : { format: 'png' };
  const { data } = await cdp.send('Page.captureScreenshot', shotOpts, sessionId);
  const tierSuffix = qualityTier ? `-${qualityTier}` : '';
  const file = join(outDir, `${prefix}${name}${tierSuffix}.${format === 'jpeg' ? 'jpg' : 'png'}`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  await cdp.send('Target.closeTarget', { targetId });
  return { file, seconds: (Date.now() - t0) / 1000, problems, bytes: statSync(file).size };
}

const server = await serve();
const origin = `http://127.0.0.1:${server.address().port}`;
const chrome = await launchChrome();
const cdp = await connect(chrome.ws);
let failed = 0;
try {
  for (const name of names) {
    const r = await capture(cdp, origin, name);
    const status = r.problems.length ? 'PROBLEMS' : 'ok';
    console.log(`${name}: ${status} · ${r.seconds.toFixed(1)} s · ${(r.bytes / 1024).toFixed(0)} KiB · ${r.file}`);
    for (const p of r.problems) console.log(`  ${p}`);
    if (r.problems.length) failed++;
  }
} finally {
  cdp.close();
  chrome.proc.kill('SIGKILL');
  server.close();
}
process.exit(failed ? 1 : 0);
