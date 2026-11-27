// Skyward Vector's hand-in program: checks game/ and screenshots/ against the bounty's caps, copies them into
// the output directory and writes the dossier the scorer recomputes from them. Node 22, standard library only,
// run as-is with `node main.ts`.

import { cpSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

// The caps the scorer's gate.json passes to buildDossier. Keeping them here, in one place, means this program
// refuses exactly what the scorer would refuse instead of handing in something it will reject.
const TEXT_MAX_BYTES = 163840;
const GAME_MAX_FILES = 993;
const GAME_MAX_BYTES = 50331648;
const INDEX_HTML_MAX_BYTES = 1048576;
const SCREENSHOTS_MIN = 3;
const SCREENSHOTS_MAX = 4;
const SCREENSHOT_MAX_BYTES = 262144;
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png'];

// The repository root is wherever this file lives, so the program works from any working directory.
const root = fileURLToPath(new URL('.', import.meta.url));
const gameDir = join(root, 'game');
const shotsDir = join(root, 'screenshots');
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

/** A refusal: one line for the person running the program, no stack trace. */
class EntryError extends Error {}

/** lstat that returns null for a missing path rather than throwing. */
function statOrNull(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** Every file and directory under `dir`, counted alike, and the files' bytes summed. */
function measureTree(dir: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    count++;
    if (entry.isDirectory()) {
      const sub = measureTree(path);
      count += sub.count;
      bytes += sub.bytes;
    } else {
      bytes += lstatSync(path).size;
    }
  }
  return { count, bytes };
}

function validateGame(): { count: number; bytes: number } {
  // Without game/ there is nothing to play; the scorer loads the game from here and nowhere else.
  const gameStat = statOrNull(gameDir);
  if (gameStat === null || !gameStat.isDirectory()) throw new EntryError('game/ is missing or not a directory');

  // The grader caps the whole output at 1000 entries; game/ gets 993 so game/ itself, screenshots/ with its
  // up to 4 images and dossier.json still fit alongside it.
  const tree = measureTree(gameDir);
  if (tree.count > GAME_MAX_FILES) {
    throw new EntryError(`game_max_files: game/ holds ${tree.count} files and directories, over the limit of ${GAME_MAX_FILES}`);
  }
  // The platform stores and serves game/ as-is; past 48 MiB the entry is refused outright.
  if (tree.bytes > GAME_MAX_BYTES) {
    throw new EntryError(`game_max_bytes: game/ holds ${tree.bytes} bytes of files, over the limit of ${GAME_MAX_BYTES}`);
  }

  // index.html is the page the browser opens and the first source the dossier shows; buildDossier refuses one
  // over 1 MiB, so catch it here with a clearer message.
  const indexStat = statOrNull(join(gameDir, 'index.html'));
  if (indexStat === null || !indexStat.isFile()) throw new EntryError('game/index.html is missing or not a regular file');
  if (indexStat.size > INDEX_HTML_MAX_BYTES) {
    throw new EntryError(`index_html_max_bytes: game/index.html is ${indexStat.size} bytes, over the limit of ${INDEX_HTML_MAX_BYTES}`);
  }
  return tree;
}

function validateScreenshots(): string[] {
  // The listing shows these renders, the first by name as the cover; an entry without them cannot be listed.
  const shotsStat = statOrNull(shotsDir);
  if (shotsStat === null || !shotsStat.isDirectory()) throw new EntryError('screenshots/ is missing or not a directory');

  // buildDossier skips dot files and embeds every other regular file as an image, so anything that is not a
  // PNG or JPEG here would be refused there; name it now instead.
  const names = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    const stat = lstatSync(join(shotsDir, name));
    if (!stat.isFile()) throw new EntryError(`screenshots/${name} is not a regular file`);
    const lower = name.toLowerCase();
    if (!IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      throw new EntryError(`screenshots/${name} is not a .jpg, .jpeg or .png image`);
    }
    // Each image is base64'd into the dossier, which has its own size budget; the gate caps each at 256 KiB.
    if (stat.size > SCREENSHOT_MAX_BYTES) {
      throw new EntryError(`screenshots.max_bytes: screenshots/${name} is ${stat.size} bytes, over the limit of ${SCREENSHOT_MAX_BYTES}`);
    }
  }

  // The bounty asks for 3 or 4 renders: fewer cannot show the game, more would push /output past its 1000 entries.
  if (names.length < SCREENSHOTS_MIN || names.length > SCREENSHOTS_MAX) {
    throw new EntryError(`screenshots.max: screenshots/ holds ${names.length} images, not ${SCREENSHOTS_MIN} or ${SCREENSHOTS_MAX}`);
  }
  return names;
}

function main(): void {
  const game = validateGame();
  const shots = validateScreenshots();

  // Clear only what this program writes, so a stale file from an earlier run cannot slip into the dossier.
  mkdirSync(outDir, { recursive: true });
  rmSync(join(outDir, 'game'), { recursive: true, force: true });
  rmSync(join(outDir, 'screenshots'), { recursive: true, force: true });
  cpSync(gameDir, join(outDir, 'game'), { recursive: true });
  cpSync(shotsDir, join(outDir, 'screenshots'), { recursive: true });

  // Built from the copies, not the sources: the scorer recomputes the dossier from what lands in the output.
  const dossier = buildDossier(outDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SCREENSHOTS_MAX, max_bytes: SCREENSHOT_MAX_BYTES },
    game_max_files: GAME_MAX_FILES,
    game_max_bytes: GAME_MAX_BYTES,
  });
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  console.log(`game/: ${game.count} files and directories, ${game.bytes} bytes`);
  console.log(`screenshots/: ${shots.length} images`);
  console.log(`dossier.json: ${dossier.byteLength} bytes, written to ${outDir}`);
}

try {
  main();
} catch (err) {
  // One line, whatever failed: our own refusals, buildDossier's DossierError, or a filesystem error.
  const message = err instanceof Error ? err.message : String(err);
  console.error(`main.ts: ${message}`);
  process.exit(1);
}
