// Builds the tablet preview of the ribbon editor into dist-preview/.
//
// The preview is the normal app with two feature switches on (see
// src/config/features.ts): the HTML ribbon over the level editor, and saving
// to this browser instead of Google Drive, because a preview opened inside
// another site's frame cannot run Google's sign-in. Nothing here changes
// what `npm run build` produces for the live site.
//
// The home-page track (public/assets/audio/menu-theme.mp3) is the project
// owner's own music, and is left off preview links on purpose; MenuScene
// simply stays silent when the track is missing.
import { build } from "vite";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = fileURLToPath(new URL("../dist-preview", import.meta.url));

process.env.VITE_RIBBON = "1";
process.env.VITE_SAVE_TO = "device";

await build({ root, build: { outDir, emptyOutDir: true } });
rmSync(`${outDir}/assets/audio/menu-theme.mp3`, { force: true });

// A one-line description for the page host's search, placed right after
// <title> as claude.ai asks of the pages it serves.
const indexPath = `${outDir}/index.html`;
const description =
  "A tablet test build of Rhopers Game Maker, a 2D platformer level maker for children. " +
  "An Office-style ribbon with File, Home, Tiles, Objects, Play and View tabs sits above a pixel-art level editor; " +
  "you paint blocks, place heroes and enemies, and test-play the level.";
writeFileSync(
  indexPath,
  readFileSync(indexPath, "utf8").replace("</title>", `</title>\n    <meta name="claude:search" content="${description}" />`),
);
console.log(`Preview built in ${outDir}`);
