// Type-only: the reader itself runs in the scene, this module only decides
// where each frame of a Sprite Studio sheet goes, so it stays Phaser-free and
// DOM-free and is settled in a unit test (see CLAUDE.md, "Keep rules
// Phaser-free").
import type { Sheet, SheetFrameRect } from "../vendor/spriteStudioSheet.js";
import { type FramePlan, frameGroupsFor, MAX_FRAMES_PER_STATE } from "./spriteFrames";

/**
 * Bringing a drawing in from Sprite Studio (GabeRhopers/sprite-studio).
 *
 * Sprite Studio is where the bigger drawings are made, and it exports every
 * project's sprites in one format: a sheet PNG plus a frames JSON (TexturePacker
 * "JSON Hash" layout with each pose's frames under `meta.animations`; spec in
 * that repo's docs/EXPORT_FORMAT.md). Its "Rhopers Game Maker" profile names
 * its poses after this game's character states — idle, walk, jump, swim, cast,
 * win, lose — so a pose maps onto a frame group by name and no translation
 * table is needed. A pose this skin has no group for is reported, not guessed.
 *
 * Only *where* is decided here. Turning a rectangle of the sheet into cells
 * (and fitting a frame of another size into the grid) is the scene's job,
 * through the same `cellsFromImageFitted` that "Trace in" already uses.
 */

/** One frame of the sheet and the slot it lands in (`walk.1`, `0`, `top`...). */
export interface StudioSlot {
  slot: string;
  pose: string;
  rect: SheetFrameRect;
}

export interface StudioImportPlan {
  slots: StudioSlot[];
  /** Poses with drawings that this skin has nowhere to put. */
  skipped: string[];
  /** Poses that had more frames than this skin plays; the extra ones were left out. */
  trimmed: string[];
}

/**
 * Where each frame of `sheet` goes for a skin with this frame plan.
 *
 * - **Character:** each pose fills the frame group of the same name, first
 *   frame in `<state>.0`, up to MAX_FRAMES_PER_STATE.
 * - **Loop (enemies, invented things):** one cycle, so the first pose with
 *   drawings fills `0`..`3`; any other pose is reported as skipped.
 * - **Tile:** the first pose's first frames fill the plan's frames in order
 *   (`top`, then `fill`).
 * - **No plan (a one-frame skin):** the first drawn frame fills `singleFrame`.
 *
 * Empty poses are ignored: an empty pose in the studio means "not drawn", the
 * same thing a blank frame means here.
 */
export function planStudioImport(sheet: Sheet, plan: FramePlan | null, singleFrame: string): StudioImportPlan {
  const drawn = sheet.poses.filter((pose) => pose.frames.length > 0);
  const result: StudioImportPlan = { slots: [], skipped: [], trimmed: [] };
  const fill = (poseName: string, frames: readonly SheetFrameRect[], slots: readonly string[]): void => {
    frames.slice(0, slots.length).forEach((rect, index) => result.slots.push({ slot: slots[index], pose: poseName, rect }));
    if (frames.length > slots.length) result.trimmed.push(poseName);
  };

  if (!plan) {
    const [first, ...rest] = drawn;
    if (first) fill(first.name, first.frames, [singleFrame]);
    result.skipped.push(...rest.map((pose) => pose.name));
    return result;
  }

  if (plan.kind === "character") {
    const groups = new Map(frameGroupsFor(plan).map((group) => [group.state, group]));
    for (const pose of drawn) {
      const group = groups.get(pose.name);
      if (!group) {
        result.skipped.push(pose.name);
        continue;
      }
      fill(pose.name, pose.frames, group.frames.slice(0, MAX_FRAMES_PER_STATE));
    }
    return result;
  }

  // Loop and tile both take one run of frames from the first drawn pose.
  const slots = plan.kind === "loop" ? (frameGroupsFor(plan)[0]?.frames ?? plan.frames) : plan.frames;
  const [first, ...rest] = drawn;
  if (first) fill(first.name, first.frames, slots);
  result.skipped.push(...rest.map((pose) => pose.name));
  return result;
}

/** The status line after an import: what came in, what did not, and that it
 * still needs a Save — the import only fills the canvas, like Trace in. */
export function studioImportSummary(plan: StudioImportPlan): string {
  const count = plan.slots.length;
  if (count === 0) {
    return plan.skipped.length > 0
      ? `Nothing matched this skin's poses (${plan.skipped.join(", ")})`
      : "That sheet has no drawn frames";
  }
  const parts = [`Brought in ${count} frame${count === 1 ? "" : "s"} — Save to keep them`];
  if (plan.trimmed.length > 0) parts.push(`left out extra frames of ${plan.trimmed.join(", ")}`);
  if (plan.skipped.length > 0) parts.push(`no place for ${plan.skipped.join(", ")}`);
  return parts.join("; ");
}

/**
 * The whole-number factor to shrink a sheet frame by before it is fitted into
 * the grid, or 1.
 *
 * Sprite Studio exports at a chosen pixel size (3x by default, its "game"
 * setting), so a 48x48 drawing arrives as a 144x144 frame. Fitting that with
 * the browser's smoothing, as `cellsFromImageFitted` does, would blend
 * neighbouring colours along every edge. Shrinking by exactly 3 with smoothing
 * off first gives back the original pixels, one for one. Only a factor that
 * divides both sides is used; anything else is left to the fit.
 */
export function studioScaleDown(rect: { w: number; h: number }, gridSize: number): number {
  const factor = Math.ceil(Math.max(rect.w, rect.h) / gridSize);
  return factor > 1 && rect.w % factor === 0 && rect.h % factor === 0 ? factor : 1;
}
