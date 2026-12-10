// Copied from GabeRhopers/sprite-studio (sheet.js, format version 1, PR #1). Replace with
// `npm install github:GabeRhopers/sprite-studio#v1.5.0` and `import ... from "sprite-studio/sheet"` once that tag exists.
// Do not edit here: change it in sprite-studio and copy it again.
/* Sprite Studio sheet format, version 1: the one export every project reads.
   A sheet is a PNG (one row per pose, one column per frame) plus a JSON file in TexturePacker's
   "JSON Hash" layout, so Phaser and other engines that read TexturePacker atlases can load it as is.
   Sprite Studio adds meta.format, meta.version, meta.frameSize and meta.animations (pose -> frames, fps).
   Spec: docs/EXPORT_FORMAT.md. Schema: schema/sprite-studio-sheet.v1.schema.json.
   Plain ES module, no dependencies: the studios use it to write sheets, projects use it to read them
   (`import { readSheet, cutFrames } from 'sprite-studio/sheet'`). Pure except cutFrames (needs a canvas). */

export const FORMAT = 'sprite-studio-sheet';
export const VERSION = 1;

/** The frame name used in `frames` and `animations`: pose name, underscore, frame number from 1. */
export const frameKey = (pose, index) => `${pose}_${index + 1}`;

/**
 * Builds the sheet JSON (no pixels). `poses` is [{ name, fps, count }] in row order; `frameW`/`frameH`
 * are one frame's size in sheet pixels (already scaled); `columns` is the number of frame columns
 * in the PNG. Optional: `app`, `image`, `scale`, `game`, `markers` (mouth, bodyRadius, framework...).
 */
export function sheetData({ poses, frameW, frameH, columns, app = 'Sprite Studio', image = 'sprite.png', scale = 1, game, markers }) {
  const frames = {};
  poses.forEach((po, r) => { for (let i = 0; i < po.count; i++) {
    frames[frameKey(po.name, i)] = { frame: { x: i * frameW, y: r * frameH, w: frameW, h: frameH }, rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: frameW, h: frameH }, sourceSize: { w: frameW, h: frameH } };
  } });
  const animations = Object.fromEntries(poses.map((po) => [po.name, { frames: Array.from({ length: po.count }, (_, i) => frameKey(po.name, i)), fps: po.fps }]));
  const meta = { app, format: FORMAT, version: VERSION, image, size: { w: frameW * columns, h: frameH * poses.length }, scale: String(scale),
    frameSize: { w: frameW, h: frameH }, animations };
  if (game) meta.game = game;
  if (markers && Object.keys(markers).length) meta.markers = markers;
  return { frames, meta };
}

const isRect = (f) => f && [f.x, f.y, f.w, f.h].every(Number.isInteger) && f.x >= 0 && f.y >= 0 && f.w > 0 && f.h > 0;

/**
 * Reads a sheet JSON (an object or its text) into poses with frame rectangles:
 * { version, game, image, size, frameSize, markers, poses: [{ name, fps, frames: [{ key, x, y, w, h }] }] }.
 * Accepts version 1, the older Sprite Studio / Cartoon Studio exports (no meta.format: version 0, same layout)
 * and plain TexturePacker hashes without animations (frames named like "walk_1" are grouped into poses).
 * Throws an Error with a plain message when the file cannot be used.
 */
export function readSheet(input) {
  let d = input;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { throw new Error('That file is not JSON.'); } }
  if (!d || typeof d !== 'object' || !d.frames || typeof d.frames !== 'object' || Array.isArray(d.frames)) throw new Error('That file has no frames. Export "Frames JSON" from Sprite Studio.');
  const meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
  if (meta.format !== undefined && meta.format !== FORMAT) throw new Error(`That file is a "${meta.format}" file, not a Sprite Studio sheet.`);
  const version = meta.format === FORMAT ? Number(meta.version) : 0;
  if (!Number.isInteger(version) || version < 0) throw new Error('That sheet has no valid version.');
  if (version > VERSION) throw new Error(`That sheet is version ${version}; this reader knows up to version ${VERSION}. Update the reader.`);
  const size = meta.size && Number.isInteger(meta.size.w) && Number.isInteger(meta.size.h) ? { w: meta.size.w, h: meta.size.h } : null;
  const rectOf = (key) => {
    const f = d.frames[key] && d.frames[key].frame;
    if (!isRect(f)) throw new Error(`Frame "${key}" has no valid position.`);
    if (size && (f.x + f.w > size.w || f.y + f.h > size.h)) throw new Error(`Frame "${key}" is outside the sheet.`);
    return { key, x: f.x, y: f.y, w: f.w, h: f.h };
  };
  let poses;
  if (meta.animations && typeof meta.animations === 'object') {
    poses = Object.entries(meta.animations).map(([name, a]) => {
      if (!a || !Array.isArray(a.frames)) throw new Error(`Pose "${name}" has no frame list.`);
      return { name, fps: Number(a.fps) > 0 ? Number(a.fps) : 6, frames: a.frames.map((k) => { if (!(k in d.frames)) throw new Error(`Pose "${name}" names a missing frame "${k}".`); return rectOf(k); }) };
    });
  } else {
    const groups = new Map();
    for (const key of Object.keys(d.frames)) {
      const m = /^(.*?)[_-]?(\d+)(\.png)?$/.exec(key); const name = m && m[1] ? m[1] : key.replace(/\.png$/, ''); const n = m ? +m[2] : 0;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({ n, rect: rectOf(key) });
    }
    poses = [...groups].map(([name, list]) => ({ name, fps: 6, frames: list.sort((a, b) => a.n - b.n).map((x) => x.rect) }));
  }
  if (!poses.length) throw new Error('That sheet has no poses.');
  const first = poses.find((p) => p.frames.length);
  const frameSize = meta.frameSize && Number.isInteger(meta.frameSize.w) ? { w: meta.frameSize.w, h: meta.frameSize.h } : first ? { w: first.frames[0].w, h: first.frames[0].h } : null;
  return { version, game: typeof meta.game === 'string' ? meta.game : null, image: typeof meta.image === 'string' ? meta.image : null,
    size, frameSize, markers: meta.markers && typeof meta.markers === 'object' ? meta.markers : null, poses };
}

/**
 * Cuts a loaded sheet picture into one canvas per frame: { [pose]: [canvas, ...] }.
 * `image` is anything drawImage takes (an Image, ImageBitmap or canvas); `sheet` is readSheet's result.
 * `makeCanvas(w, h)` defaults to a DOM canvas; pass `(w, h) => new OffscreenCanvas(w, h)` in a worker.
 * Each canvas's toDataURL('image/png') gives a frame PNG for projects that keep one picture per frame.
 */
export function cutFrames(image, sheet, makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })) {
  const out = {};
  for (const po of sheet.poses) out[po.name] = po.frames.map((f) => {
    const c = makeCanvas(f.w, f.h); const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(image, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h); return c;
  });
  return out;
}
