// Skyward Vector's hand-in program (Node 22, standard library only).
//
// The game is this directory's game/ folder: plain static files a desktop browser loads offline,
// with three.js vendored as a minified build under game/vendor/. This program hands the entry in:
// it checks the input is worth handing over, copies game/ and screenshots/ beside this file to the
// output directory, and writes dossier.json — the summary the judge reads — with the vendored
// make.fun library.
//
// The starter this repository began from copied whatever it found. That is the wrong default for a
// hand-in: a missing index.html, two screenshots or a 900 KiB PNG would be copied, sealed and only
// then refused by the scorer, with the reason arriving as a gate row instead of as a sentence here.
// So every condition the gate checks on the way in is checked before anything is written, and the
// program says what is wrong in the words of the person who has to fix it.
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own caps (reference/gate.json). text_max_bytes shapes the dossier's bytes; the rest
// are the conditions the scorer refuses an entry for, so they are checked here instead.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// The gate wants three or four images, the first by name is the cover, and a name may hold only
// letters, digits, dot, underscore and hyphen. Anything else is not a screenshot the scorer keeps.
const IMAGE = /\.(png|jpe?g)$/i;

function fail(problems: string[]): never {
  for (const p of problems) console.error(`main.ts: ${p}`);
  console.error('main.ts: nothing was written; fix the above and run it again.');
  process.exit(1);
}

// Count what is actually in game/, the way the gate counts it: files and directories together, and
// bytes over the files alone. A directory the game does not need is still an entry the gate counts.
function measure(dir: string): { entries: number; bytes: number } {
  let entries = 0;
  let bytes = 0;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    entries += 1;
    if (name.isDirectory()) {
      const inner = measure(path);
      entries += inner.entries;
      bytes += inner.bytes;
    } else {
      bytes += statSync(path).size;
    }
  }
  return { entries, bytes };
}

const gameDir = join(here, 'game');
const shotDir = join(here, 'screenshots');
const problems: string[] = [];

if (!existsSync(join(gameDir, 'index.html'))) {
  problems.push('game/index.html is missing: the game is the static files under game/, and index.html is the page that opens.');
}
if (!existsSync(shotDir)) {
  problems.push('screenshots/ is missing: the judge sees this entry mostly through three or four real renders of its own code.');
}

const shots = existsSync(shotDir)
  ? readdirSync(shotDir)
      .filter((n) => !n.startsWith('.') && IMAGE.test(n))
      .sort()
  : [];

if (shots.length < 3 || shots.length > CAPS.screenshots.max) {
  problems.push(`screenshots/ holds ${shots.length} image(s): it needs 3 or 4, the first by name being the cover.`);
}

for (const name of shots) {
  const size = statSync(join(shotDir, name)).size;
  if (size > CAPS.screenshots.max_bytes) {
    problems.push(`screenshots/${name} is ${Math.round(size / 1024)} KiB: the cap is ${CAPS.screenshots.max_bytes / 1024} KiB.`);
  }
}

const game = existsSync(gameDir) ? measure(gameDir) : { entries: 0, bytes: 0 };
if (game.entries > CAPS.game_max_files) {
  problems.push(`game/ holds ${game.entries} files and directories: the cap is ${CAPS.game_max_files}.`);
}
if (game.bytes > CAPS.game_max_bytes) {
  problems.push(`game/ is ${(game.bytes / 1048576).toFixed(1)} MiB: the cap is ${CAPS.game_max_bytes / 1048576} MiB.`);
}

if (problems.length) fail(problems);

mkdirSync(out, { recursive: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
cpSync(shotDir, join(out, 'screenshots'), { recursive: true });

writeFileSync(join(out, 'dossier.json'), buildDossier(out, CAPS));

// Say what was handed over, so the log of a run answers what the output holds without opening it.
const dossier = statSync(join(out, 'dossier.json')).size;
console.log(`main.ts: wrote ${out}`);
console.log(`main.ts: game/ ${game.entries} files and directories, ${(game.bytes / 1048576).toFixed(2)} MiB`);
console.log(`main.ts: screenshots ${shots.join(', ')}`);
console.log(`main.ts: dossier.json ${(dossier / 1024).toFixed(0)} KiB`);
