import { describe, expect, it } from "vitest";
import { readSheet, sheetData } from "../vendor/spriteStudioSheet.js";
import { CHARACTER_SKIN_ID, framePlanFor } from "./spriteFrames";
import { planStudioImport, studioImportSummary, studioScaleDown } from "./studioSheet";

/** A sheet exactly as Sprite Studio's exporter writes it, read back through the
 * same reader the scene uses — so these tests pin the real format, not a
 * hand-typed imitation of it. */
const sheet = (poses: { name: string; count: number }[], size = 48) =>
  readSheet(sheetData({ poses: poses.map((p) => ({ ...p, fps: 6 })), frameW: size, frameH: size, columns: 5, game: "gm" }));

const character = framePlanFor(CHARACTER_SKIN_ID);

describe("planStudioImport", () => {
  it("puts each pose of a hero into the frame group of the same name", () => {
    const plan = planStudioImport(sheet([{ name: "idle", count: 1 }, { name: "walk", count: 3 }, { name: "jump", count: 1 }]), character, "single");
    expect(plan.slots.map((s) => s.slot)).toEqual(["idle.0", "walk.0", "walk.1", "walk.2", "jump.0"]);
    // Row 1 of the sheet, third column: where the exporter put walk_3.
    expect(plan.slots[3].rect).toMatchObject({ key: "walk_3", x: 96, y: 48, w: 48, h: 48 });
    expect(plan.skipped).toEqual([]);
    expect(plan.trimmed).toEqual([]);
  });

  it("keeps the first four frames of a longer pose and says so", () => {
    const plan = planStudioImport(sheet([{ name: "walk", count: 5 }]), character, "single");
    expect(plan.slots.map((s) => s.slot)).toEqual(["walk.0", "walk.1", "walk.2", "walk.3"]);
    expect(plan.trimmed).toEqual(["walk"]);
  });

  it("reports a pose the hero has no state for instead of guessing", () => {
    const plan = planStudioImport(sheet([{ name: "idle", count: 1 }, { name: "bite", count: 2 }]), character, "single");
    expect(plan.slots.map((s) => s.slot)).toEqual(["idle.0"]);
    expect(plan.skipped).toEqual(["bite"]);
  });

  it("ignores poses that were never drawn", () => {
    const plan = planStudioImport(sheet([{ name: "idle", count: 1 }, { name: "win", count: 0 }]), character, "single");
    expect(plan.slots).toHaveLength(1);
    expect(plan.skipped).toEqual([]);
  });

  it("gives an enemy the first drawn pose as its loop", () => {
    const plan = planStudioImport(sheet([{ name: "idle", count: 0 }, { name: "move", count: 2 }, { name: "hurt", count: 1 }], 32), framePlanFor("enemy-bat"), "single");
    expect(plan.slots.map((s) => [s.slot, s.rect.key])).toEqual([["0", "move_1"], ["1", "move_2"]]);
    expect(plan.skipped).toEqual(["hurt"]);
  });

  it("gives a one-frame skin the first drawn frame", () => {
    const plan = planStudioImport(sheet([{ name: "idle", count: 2 }], 32), null, "single");
    expect(plan.slots.map((s) => [s.slot, s.rect.key])).toEqual([["single", "idle_1"]]);
    expect(plan.trimmed).toEqual(["idle"]);
  });
});

describe("studioImportSummary", () => {
  it("says what came in and that it still needs a Save", () => {
    const plan = planStudioImport(sheet([{ name: "walk", count: 5 }, { name: "bite", count: 1 }]), character, "single");
    expect(studioImportSummary(plan)).toBe("Brought in 4 frames — Save to keep them; left out extra frames of walk; no place for bite");
  });

  it("says plainly when nothing fits", () => {
    expect(studioImportSummary(planStudioImport(sheet([{ name: "bite", count: 1 }]), character, "single"))).toBe(
      "Nothing matched this skin's poses (bite)",
    );
    expect(studioImportSummary(planStudioImport(sheet([{ name: "idle", count: 0 }]), character, "single"))).toBe(
      "That sheet has no drawn frames",
    );
  });
});

describe("studioScaleDown", () => {
  it("undoes Sprite Studio's export pixel size exactly", () => {
    expect(studioScaleDown({ w: 144, h: 144 }, 48)).toBe(3); // 48x48 hero exported at 3x
    expect(studioScaleDown({ w: 96, h: 144 }, 48)).toBe(3); // 32x48 hero at 3x
    expect(studioScaleDown({ w: 64, h: 64 }, 32)).toBe(2);
  });

  it("leaves frames that already fit, or do not divide evenly, to the fit", () => {
    expect(studioScaleDown({ w: 48, h: 48 }, 48)).toBe(1);
    expect(studioScaleDown({ w: 32, h: 48 }, 48)).toBe(1);
    expect(studioScaleDown({ w: 100, h: 100 }, 48)).toBe(1);
  });
});
