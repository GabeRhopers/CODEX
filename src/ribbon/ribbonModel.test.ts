import { describe, expect, it } from "vitest";
import { chooseRibbonMode, CONFIRM_WINDOW_MS, confirmTap, fitGroups, MeasuredGroup, RIBBON_TABS } from "./ribbonModel";

const g = (large: number, small: number, icons: number): MeasuredGroup => ({ widths: { large, small, icons } });

describe("RIBBON_TABS", () => {
  it("keeps to seven tabs or fewer, Home right after File", () => {
    expect(RIBBON_TABS.length).toBeLessThanOrEqual(7);
    expect(RIBBON_TABS.slice(0, 2).map((t) => t.id)).toEqual(["file", "home"]);
  });
  it("starts every tab with a different letter", () => {
    const letters = RIBBON_TABS.map((t) => t.label[0]);
    expect(new Set(letters).size).toBe(letters.length);
  });
});

describe("chooseRibbonMode", () => {
  it("is single-line under 900 px wide", () => {
    expect(chooseRibbonMode(768, "auto")).toBe("single");
    expect(chooseRibbonMode(899, "auto")).toBe("single");
  });
  it("is classic on a landscape tablet", () => {
    expect(chooseRibbonMode(1024, "auto")).toBe("classic");
    expect(chooseRibbonMode(1366, "auto")).toBe("classic");
  });
  it("follows the person's own choice over the width", () => {
    expect(chooseRibbonMode(768, "classic")).toBe("classic");
    expect(chooseRibbonMode(1366, "single")).toBe("single");
  });
});

describe("fitGroups", () => {
  const groups = [g(200, 120, 60), g(200, 120, 60), g(200, 120, 60)];
  it("keeps every group large when there is room", () => {
    expect(fitGroups(groups, 600)).toEqual(["large", "large", "large"]);
  });
  it("shrinks the rightmost group first", () => {
    expect(fitGroups(groups, 540)).toEqual(["large", "large", "small"]);
  });
  it("takes every group one step before any takes a second", () => {
    expect(fitGroups(groups, 360)).toEqual(["small", "small", "small"]);
    expect(fitGroups(groups, 300)).toEqual(["small", "small", "icons"]);
  });
  it("stays at icons when even that does not fit", () => {
    expect(fitGroups(groups, 50)).toEqual(["icons", "icons", "icons"]);
  });
  it("counts the gaps between groups", () => {
    expect(fitGroups(groups, 600, 8)).toEqual(["large", "large", "small"]);
  });
});

describe("confirmTap", () => {
  it("arms on the first tap and runs on a second inside the window", () => {
    const first = confirmTap(null, 1000);
    expect(first).toEqual({ run: false, armedAt: 1000 });
    expect(confirmTap(first.armedAt, 1000 + CONFIRM_WINDOW_MS)).toEqual({ run: true, armedAt: null });
  });
  it("re-arms instead of running once the window has passed", () => {
    expect(confirmTap(1000, 1001 + CONFIRM_WINDOW_MS)).toEqual({ run: false, armedAt: 1001 + CONFIRM_WINDOW_MS });
  });
});
